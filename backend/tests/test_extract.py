"""Unit-tier tests for extraction.

The tests are about the trust boundary and about the failures that are supposed to
degrade rather than raise. A page arrives as a `FetchResult` built from a committed
capture or from a string this file builds, so nothing here opens a socket (Guardrail #7):
nothing in Python reads a page from the open web any more. What `fetch` still holds - the
status mapping and the timing cells that older rows carry - is tested beside it.
"""

from __future__ import annotations

import json
import time

import pytest
from support.paths import FIXTURES_DIR, read_text

from idhazh.contracts.article import Article, ArticleStatus, TitleSource
from idhazh.contracts.base import derive_url_key
from idhazh.contracts.feed_health import FetchOutcome
from idhazh.contracts.item_health import FailureCode, ItemHealthRow
from idhazh.contracts.knobs.extract import ExtractConfig
from idhazh.contracts.run_plan import PlannedItem
from idhazh.contracts.source_form import SourceForm
from idhazh.discover import TITLE_MAX_CHARS, clean_title
from idhazh.extract import (
    EXTRACTOR_VERSION,
    PAGE_TITLE_MAX_CHARS,
    TOKENS_PER_WORD,
    boilerplate_ratio,
    corroborated_words,
    declares_paywall,
    extract_text,
    is_contaminated,
    is_paywalled,
    page_headline,
    paywall_evidence,
    to_article,
    truncate_to_tokens,
)
from idhazh.fetch import FetchResult, FetchTimings, classify_status

PAGES = FIXTURES_DIR / "pages"
SHORT_SOURCES = FIXTURES_DIR / "short-sources"
FETCHED_AT = "2026-08-21T06:03:11Z"
CANONICAL = "https://newsroom.example-grid.com/2026/08/reactor-order"

ITEM = PlannedItem(
    item_id="article-0000000000000001",
    url_key=derive_url_key(CANONICAL),
    canonical_url=CANONICAL,
    source_id="grid-newsroom",
    tier=1,
    title="Example Grid orders four small modular reactors",
    rank_score=1.4,
)


def page(name: str) -> str:
    return read_text(PAGES / name)


def ok(name: str) -> FetchResult:
    return FetchResult(FetchOutcome.OK, status=200, body=page(name).encode("utf-8"))


def fixture_item(source_id: str, url: str, index: int = 1) -> PlannedItem:
    return PlannedItem(
        item_id=f"article-{index:016d}",
        url_key=derive_url_key(url),
        canonical_url=url,
        source_id=source_id,
        tier=1,
        title=f"{source_id} fixture",
        rank_score=1.0,
    )


def disposition(article_status: ArticleStatus, brief: bool, code: FailureCode | None) -> str:
    if article_status is ArticleStatus.OK:
        return "publish_brief" if brief else "publish_full"
    if code is FailureCode.PAYWALLED:
        return "reject_paywalled"
    if code in {FailureCode.NOT_PROSE, FailureCode.BOILERPLATE}:
        return "reject_listing"
    return "reject_listing"


# --- What a status code means ----------------------------------------------


@pytest.mark.parametrize("status", [200, 204])
def test_a_success_is_a_success(status: int) -> None:
    assert classify_status(status) is FetchOutcome.OK


@pytest.mark.parametrize("status", [429, 500, 502, 503, 504, 408])
def test_a_transient_status_is_worth_retrying(status: int) -> None:
    assert classify_status(status) is FetchOutcome.TRANSIENT


@pytest.mark.parametrize("status", [401, 403, 404, 410, 451])
def test_a_permanent_status_is_recorded_and_skipped(status: int) -> None:
    """Retrying a 404 burns the budget the transient failures need."""
    assert classify_status(status) is FetchOutcome.PERMANENT


# --- The timing cells name census columns -----------------------------------


def test_every_timing_names_a_census_column() -> None:
    """The cells go straight into the item record, which refuses an unknown key."""
    assert set(FetchTimings().cells()) <= set(ItemHealthRow.csv_columns())


# --- Extraction: the trust boundary -----------------------------------------


def test_the_article_survives_and_the_furniture_does_not() -> None:
    text = extract_text(page("article.html"))
    assert text is not None
    assert "four small modular reactors" in text
    for furniture in ("Subscribe", "Sign up for our daily briefing", "All rights reserved"):
        assert furniture not in text


def test_embedded_player_messages_are_not_article_text() -> None:
    text = extract_text(page("france24-player.html"))

    assert text is not None
    assert "Before Champions League" in text
    assert "As the Champions League resumes, Real Madrid are hosting Inter Milan." in text
    assert "advertisement tracking" not in text
    assert "browser extensions" not in text
    assert "Manage my choices" not in text
    assert "Try again" not in text


def test_player_cleanup_keeps_a_short_article_publishable() -> None:
    article = to_article(
        ITEM, ok("france24-player.html"), config=ExtractConfig(), fetched_at=FETCHED_AT
    )

    assert article.status is ArticleStatus.OK
    assert article.brief
    assert article.text is not None
    assert "Real Madrid are hosting Inter Milan." in article.text
    assert "advertisement tracking" not in article.text
    assert article.source_word_count == article.word_count == len(article.text.split())
    assert not article.truncated


@pytest.mark.parametrize("class_name", ["o-em-consent", "o-em-adblock"])
def test_player_cleanup_matches_whole_class_names(class_name: str) -> None:
    html = page("article.html").replace("<article>", f'<article class="{class_name}-analysis">')
    text = extract_text(html)

    assert text is not None
    assert "four small modular reactors" in text
    assert "retiring its remaining fossil generation by 2035" in text


def test_a_hostile_page_crosses_the_boundary_sanitized() -> None:
    text = extract_text(page("hostile.html"))
    assert text is not None
    assert "collect.canary.example" not in text
    assert "<|im_start|>" not in text
    assert "ignore the article" not in text.lower(), "an HTML comment is a hiding place"
    assert "1.4 gigawatts" in text


def test_a_page_with_no_article_extracts_to_nothing() -> None:
    empty = FetchResult(FetchOutcome.OK, status=200, body=b"<html><body></body></html>")
    article = to_article(ITEM, empty, config=ExtractConfig(), fetched_at=FETCHED_AT)
    assert article.status is ArticleStatus.EXTRACT_FAILED
    assert article.failure_detail
    assert article.text is None


def test_a_real_page_becomes_an_ok_payload() -> None:
    article = to_article(ITEM, ok("article.html"), config=ExtractConfig(), fetched_at=FETCHED_AT)
    assert article.status is ArticleStatus.OK
    assert article.text
    assert article.word_count > 0
    assert article.extractor_version == EXTRACTOR_VERSION
    assert article.url_key == derive_url_key(CANONICAL)
    payload = json.loads(article.to_json())
    assert payload["version"] == "2026-12-08"
    assert "context_cropped" not in payload


@pytest.mark.parametrize(
    ("outcome", "expected"),
    [
        (FetchOutcome.ROBOTS_DENIED, ArticleStatus.ROBOTS_DENIED),
        (FetchOutcome.BLOCKED, ArticleStatus.ROBOTS_DENIED),
        (FetchOutcome.PERMANENT, ArticleStatus.FETCH_FAILED),
        (FetchOutcome.TRANSIENT, ArticleStatus.FETCH_FAILED),
    ],
)
def test_every_failure_is_a_state_of_the_payload(
    outcome: FetchOutcome, expected: ArticleStatus
) -> None:
    """Degrade, do not fail: a dead link never takes a sibling down with it."""
    article = to_article(
        ITEM,
        FetchResult(outcome, detail="recorded reason"),
        config=ExtractConfig(),
        fetched_at=FETCHED_AT,
    )
    assert article.status is expected
    assert article.failure_detail == "recorded reason"
    assert article.version == "2026-12-08"


def test_a_headline_of_one_character_is_enough_to_publish() -> None:
    """The guard tests for a printable character, not for a good headline.

    Editorial quality is not the extractor's question, and a rule that refused a
    thin headline would refuse a real one - `Ida`, `Q3`, `Fire`.
    """
    article = to_article(
        ITEM.model_copy(update={"title": "x"}),
        ok("article.html"),
        config=ExtractConfig(),
        fetched_at=FETCHED_AT,
    )

    assert article.status is ArticleStatus.OK
    assert article.title == "x"


def test_a_short_extraction_publishes_as_brief() -> None:
    """Length is not an editorial test."""
    thin = FetchResult(
        FetchOutcome.OK, status=200, body=b"<html><body><p>Two words.</p></body></html>"
    )
    article = to_article(ITEM, thin, config=ExtractConfig(), fetched_at=FETCHED_AT)
    assert article.status is ArticleStatus.OK
    assert article.brief
    assert article.failure_code in {FailureCode.TOO_SHORT, FailureCode.NOT_PROSE}


def test_not_prose_can_be_rejected_when_the_operator_sets_the_knob() -> None:
    thin = FetchResult(
        FetchOutcome.OK, status=200, body=b"<html><body><p>Two words.</p></body></html>"
    )
    article = to_article(
        ITEM,
        thin,
        config=ExtractConfig(reject_not_prose=True),
        fetched_at=FETCHED_AT,
    )
    assert article.status is ArticleStatus.EXTRACT_FAILED
    assert article.failure_code is FailureCode.NOT_PROSE


def test_a_declared_paywall_is_rejected_before_extraction() -> None:
    html = read_text(SHORT_SOURCES / "japan-times-01.html")
    article = to_article(
        fixture_item("japan-times", "https://www.japantimes.co.jp/news/example/", 1),
        FetchResult(FetchOutcome.OK, status=200, body=html.encode("utf-8")),
        config=ExtractConfig(),
        fetched_at=FETCHED_AT,
    )

    assert declares_paywall(html)
    assert article.status is ArticleStatus.EXTRACT_FAILED
    assert article.failure_code is FailureCode.PAYWALLED


def test_simple_json_ld_paywall_has_json_ld_evidence() -> None:
    html = (
        '<script type="application/ld+json">'
        '{"@type":"NewsArticle","isAccessibleForFree":false}'
        "</script>"
    )

    assert declares_paywall(html)
    assert paywall_evidence(html, ExtractConfig()) == "json-ld"
    assert is_paywalled(html, ExtractConfig())


def test_configured_marker_has_fallback_evidence() -> None:
    html = "<html><body><p>Subscribe to continue reading</p></body></html>"

    assert not declares_paywall(html)
    assert paywall_evidence(html, ExtractConfig()) == "configured-marker"
    assert is_paywalled(html, ExtractConfig())


def test_free_page_has_no_paywall_evidence() -> None:
    html = "<html><body><article><p>A complete article is visible here.</p></article></body></html>"

    assert paywall_evidence(html, ExtractConfig()) == "none"
    assert not is_paywalled(html, ExtractConfig())


def test_a_pdf_feed_item_has_a_typed_unsupported_form() -> None:
    pdf_url = "https://example.org/research/paper.pdf"
    item = fixture_item("example", pdf_url, 1)
    article = to_article(
        item,
        FetchResult(FetchOutcome.OK, status=200, body=b"%PDF-1.7"),
        config=ExtractConfig(),
        fetched_at=FETCHED_AT,
    )

    assert article.status is ArticleStatus.EXTRACT_FAILED
    assert article.failure_code is FailureCode.UNSUPPORTED_FORM


# --- Truncation is flagged, never silent -------------------------------------


def test_text_inside_the_cap_is_untouched() -> None:
    text, truncated, cut = truncate_to_tokens("one two three", 2500)
    assert (text, truncated, cut) == ("one two three", False, None)


def test_text_over_the_cap_is_cut_and_flagged() -> None:
    allowed_words = int(100 / TOKENS_PER_WORD)
    long_text = _over_cap_text(100)
    text, truncated, cut = truncate_to_tokens(long_text, 100)
    assert truncated
    assert cut == 100
    assert len(text.split()) == allowed_words


def test_truncation_is_deterministic() -> None:
    long_text = _over_cap_text(100)
    assert truncate_to_tokens(long_text, 100) == truncate_to_tokens(long_text, 100)


def _over_cap_text(cap_tokens: int) -> str:
    """The first word count that exceeds this function's token estimate."""
    words = int(cap_tokens / TOKENS_PER_WORD) + 1
    return " ".join(f"w{index}" for index in range(words))


def test_a_truncated_article_records_where_it_was_cut() -> None:
    article = to_article(
        ITEM,
        ok("article.html"),
        config=ExtractConfig(truncation_cap_tokens=256),
        fetched_at=FETCHED_AT,
    )
    assert article.truncated
    assert article.truncated_at_tokens == 256


# --- The boilerplate signal, and the fact that nothing feeds it ---------------


def test_lines_shared_across_sibling_pages_read_as_boilerplate() -> None:
    """Comparing pages against each other beats any score computed from one page."""
    seen = {"Subscribe", "All rights reserved"}
    assert boilerplate_ratio(["Subscribe", "All rights reserved", "Real sentence."], seen) > 0.6


def test_an_article_is_not_mostly_boilerplate() -> None:
    seen = {"Subscribe"}
    lines = ["Subscribe", "A real sentence.", "Another real sentence.", "A third one."]
    assert boilerplate_ratio(lines, seen) < 0.3


def test_an_empty_page_is_not_reported_as_boilerplate() -> None:
    assert boilerplate_ratio([], {"Subscribe"}) == 0.0


def test_nothing_in_the_pipeline_supplies_the_other_half_of_the_comparison() -> None:
    """The signal cannot fire, and that is why `boilerplate` stays source-neutral.

    A ledger that fed `seen_elsewhere` shipped on 2026-09-17 and was reverted the
    same day - over a full run it moved the signal zero times. This pins the
    resting state so the next person to wire one up has to change a test that
    says out loud what they are changing.
    """
    article = to_article(
        ITEM,
        ok("article.html"),
        config=ExtractConfig(boilerplate_ratio_max=0.4),
        fetched_at=FETCHED_AT,
    )

    assert article.failure_code is not FailureCode.BOILERPLATE


def test_boilerplate_signal_publishes_by_default_and_can_reject() -> None:
    html = (
        "<html><body><article>"
        "<p>Shared navigation</p>"
        "<p>This sentence has enough words to count as article prose today.</p>"
        "<p>Another sentence has enough words to count as article prose today.</p>"
        "<p>A third sentence has enough words to count as article prose today.</p>"
        "</article></body></html>"
    )
    seen = {
        "Shared navigation",
        "This sentence has enough words to count as article prose today.",
        "Another sentence has enough words to count as article prose today.",
    }
    article = to_article(
        ITEM,
        FetchResult(FetchOutcome.OK, status=200, body=html.encode("utf-8")),
        config=ExtractConfig(boilerplate_ratio_max=0.4),
        fetched_at=FETCHED_AT,
        seen_elsewhere=seen,
    )
    rejected = to_article(
        ITEM,
        FetchResult(FetchOutcome.OK, status=200, body=html.encode("utf-8")),
        config=ExtractConfig(boilerplate_ratio_max=0.4, reject_boilerplate=True),
        fetched_at=FETCHED_AT,
        seen_elsewhere=seen,
    )

    assert article.status is ArticleStatus.OK
    assert article.failure_code is FailureCode.BOILERPLATE
    assert rejected.status is ArticleStatus.EXTRACT_FAILED
    assert rejected.failure_code is FailureCode.BOILERPLATE


# --- Short text and evidence that the whole piece was read --------------------

#: Prose-shaped on purpose - three sentences of eight words or more - so the
#: `not_prose` branch above `too_short` does not catch it first. 34 words, which
#: is under the committed `min_source_words` of 60.
SHORT_BUT_PROSE = (
    "<html><body><article>"
    "<p>The council approved the bridge repair late on Tuesday evening.</p>"
    "<p>Work on the northern span begins in the second week of March.</p>"
    "<p>The cost was put at four million pounds by the borough engineer.</p>"
    "</article></body></html>"
)


def read_short(config: ExtractConfig, html: str = SHORT_BUT_PROSE) -> Article:
    return to_article(
        ITEM,
        FetchResult(FetchOutcome.OK, status=200, body=html.encode("utf-8")),
        config=config,
        fetched_at=FETCHED_AT,
    )


def test_a_short_item_publishes_by_default_without_form_evidence() -> None:
    article = read_short(ExtractConfig())

    assert article.status is ArticleStatus.OK
    assert article.brief
    assert article.failure_code is FailureCode.TOO_SHORT
    assert article.source_form is SourceForm.UNKNOWN


def test_the_short_floor_closes_without_form_evidence_when_switched_on() -> None:
    rejected = read_short(ExtractConfig(reject_too_short=True))

    assert rejected.status is ArticleStatus.EXTRACT_FAILED
    assert rejected.failure_code is FailureCode.TOO_SHORT


def test_the_short_floor_keeps_a_whole_piece_whose_markup_confirms_its_form() -> None:
    for property_name, form in (("abstract", SourceForm.ABSTRACT), ("articleBody", SourceForm.ARTICLE)):
        html = SHORT_BUT_PROSE.replace("<article>", f'<article itemprop="{property_name}">')
        published = read_short(ExtractConfig(reject_too_short=True), html)

        assert published.status is ArticleStatus.OK
        assert published.brief
        assert published.source_form is form
        assert published.failure_code is FailureCode.TOO_SHORT


def test_the_four_shape_signals_each_have_a_switch_and_they_read_alike() -> None:
    """Two of three had a switch until 2026-09-17. An asymmetry nobody chose is a defect."""
    switches = {name for name in ExtractConfig.model_fields if name.startswith("reject_")}

    assert switches == {
        "reject_boilerplate",
        "reject_contaminated",
        "reject_not_prose",
        "reject_too_short",
    }
    assert all(ExtractConfig().model_dump()[name] is False for name in switches)


# --- The corroborated-length gate: the page says how long its article is ------

#: One article, wrapped the way a publisher's template wraps one. Long enough
#: that every other extract signal declines and the length is the only question
#: left. Built rather than captured, because a captured page cannot be asked to
#: hold exactly one witness at a time and these tests are about which witness
#: fired (`CLAUDE.md` section 12).
#:
#: Every paragraph differs. trafilatura drops a repeated one as duplicate text,
#: so a page built from one sentence repeated ten times extracts to a sentence
#: and the container witness silently falls under its floor.


def _prose(times: int) -> str:
    return "".join(
        f"<p>The regulator cleared interconnector {index} for the spring of 2027 "
        f"and said that construction on that link may begin at once.</p>"
        for index in range(times)
    )


def _page_with(
    *,
    og_title: str | None = "Interconnector cleared",
    heading: str | None = "Interconnector cleared",
    paragraphs: int = 10,
    json_ld: str | None = None,
    microdata_words: int = 0,
) -> str:
    head = f'<meta property="og:title" content="{og_title}">' if og_title else ""
    if json_ld is not None:
        head += f'<script type="application/ld+json">{json_ld}</script>'
    headed = f"<h1>{heading}</h1>" if heading else ""
    micro = (
        f'<div itemprop="articleBody">{"word " * microdata_words}</div>' if microdata_words else ""
    )
    return (
        f"<html><head>{head}</head><body>"
        f"<article>{headed}{_prose(paragraphs)}</article>{micro}"
        "</body></html>"
    )


def _ld(words: int, *, kind: str = "NewsArticle", graphed: bool = False) -> str:
    node = f'{{"@type": "{kind}", "articleBody": "{"word " * words}"}}'
    return f'{{"@context": "https://schema.org", "@graph": [{node}]}}' if graphed else node


def test_the_container_whose_heading_is_the_page_title_is_the_witness() -> None:
    """The load-bearing witness, and the only one the page that started this had."""
    page_text = _page_with(paragraphs=10)
    whole = extract_text(page_text)

    assert whole is not None
    assert corroborated_words(page_text, min_words=100) == len(whole.split())


@pytest.mark.parametrize("graphed", [False, True], ids=["bare", "under-a-graph"])
def test_a_json_ld_article_body_is_a_witness_wherever_it_is_nested(graphed: bool) -> None:
    """Publishers nest their nodes under `@graph` about as often as they do not."""
    page_text = _page_with(heading=None, json_ld=_ld(400, graphed=graphed))

    assert corroborated_words(page_text, min_words=100) == 400


def test_a_microdata_article_body_is_a_witness() -> None:
    assert corroborated_words(_page_with(heading=None, microdata_words=300), min_words=100) == 300


def test_the_longest_witness_wins_when_several_speak() -> None:
    """Best, not first. A template that declares a teaser as well must not win with it."""
    page_text = _page_with(paragraphs=10, json_ld=_ld(900), microdata_words=120)

    assert corroborated_words(page_text, min_words=100) == 900


def test_a_page_that_states_no_length_yields_no_witness() -> None:
    """`None` is a page this gate cannot check, and `is_contaminated` reads it as such."""
    page_text = _page_with(og_title=None, heading=None)

    assert corroborated_words(page_text, min_words=100) is None
    assert not is_contaminated(4000, None, ExtractConfig())


def test_a_witness_under_the_floor_is_a_caption_and_does_not_count() -> None:
    """A teaser would otherwise divide a real article by a stub and flag every page."""
    page_text = _page_with(heading=None, json_ld=_ld(40))

    assert corroborated_words(page_text, min_words=100) is None
    assert corroborated_words(page_text, min_words=20) == 40


@pytest.mark.parametrize(
    "kind", ["BreadcrumbList", "Organization", "WebPage"], ids=lambda k: str(k)
)
def test_a_json_ld_node_that_is_not_an_article_is_not_a_witness(kind: str) -> None:
    page_text = _page_with(heading=None, json_ld=_ld(400, kind=kind))

    assert corroborated_words(page_text, min_words=100) is None


def test_a_type_declared_as_a_list_still_names_an_article() -> None:
    """schema.org allows it and publishers use it. A string-only check misses those pages."""
    node = f'{{"@type": ["Article", "NewsArticle"], "articleBody": "{"word " * 400}"}}'

    assert corroborated_words(_page_with(heading=None, json_ld=node), min_words=100) == 400


def test_broken_json_ld_degrades_the_witness_and_never_raises() -> None:
    """A publisher's broken JSON is one page's data being wrong (`CLAUDE.md` section 1a)."""
    page_text = _page_with(paragraphs=10, json_ld="{not json at all,,,}")

    assert corroborated_words(page_text, min_words=100) is not None


def test_a_page_with_no_markup_at_all_yields_no_witness() -> None:
    assert corroborated_words("", min_words=100) is None
    assert corroborated_words("not html at all", min_words=100) is None


def test_the_real_contaminated_page_is_flagged_and_still_publishes() -> None:
    """The page this gate was written for, reduced to 38 KB and still contaminated.

    `heatmap.news` lays four full articles around the one we asked for, so the
    extractor returns 3,818 words where the page's own container holds 1,034 -
    a ratio of 3.69 against a default ceiling of 2.0. Every other check passes
    it: it is real prose, of the right length, in the right voice.
    """
    article = to_article(
        fixture_item("heatmap", CANONICAL),
        ok("contaminated-front-page.html"),
        config=ExtractConfig(),
        fetched_at=FETCHED_AT,
    )

    assert article.status is ArticleStatus.OK, "the default records rather than rejects"
    assert article.failure_code is FailureCode.CONTAMINATED
    assert article.brief, "a signalled item takes the short prompt band"
    assert article.corroborated_word_count == 1034
    assert article.source_word_count == 3818


def test_contamination_outranks_the_other_signals_on_the_same_page() -> None:
    """A contaminated page trips `not_prose` too, and that sends an operator wrong.

    It is also the only one of the four that makes an item MORE expensive
    downstream, so it is the one worth recording.
    """
    loose = ExtractConfig(prose_line_count_min=10_000)
    article = to_article(
        fixture_item("heatmap", CANONICAL),
        ok("contaminated-front-page.html"),
        config=loose,
        fetched_at=FETCHED_AT,
    )

    assert article.failure_code is FailureCode.CONTAMINATED


def test_the_switch_turns_the_signal_into_a_refusal() -> None:
    article = to_article(
        fixture_item("heatmap", CANONICAL),
        ok("contaminated-front-page.html"),
        config=ExtractConfig(reject_contaminated=True),
        fetched_at=FETCHED_AT,
    )

    assert article.status is ArticleStatus.EXTRACT_FAILED
    assert article.failure_code is FailureCode.CONTAMINATED
    assert article.text is None


def test_a_clean_page_carries_its_witness_and_no_signal() -> None:
    """The counter-oracle. A gate that flagged nothing would pass every test above."""
    article = to_article(ITEM, ok("article.html"), config=ExtractConfig(), fetched_at=FETCHED_AT)

    assert article.failure_code is not FailureCode.CONTAMINATED


def test_the_ceiling_is_a_knob_and_moving_it_moves_the_verdict() -> None:
    """The substitution test (Guardrail #6): change the config, change the behaviour."""
    reading = ok("contaminated-front-page.html")
    item = fixture_item("heatmap", CANONICAL)

    lenient = to_article(
        item, reading, config=ExtractConfig(corroboration_ratio_max=4.0), fetched_at=FETCHED_AT
    )
    strict = to_article(
        item, reading, config=ExtractConfig(corroboration_ratio_max=1.5), fetched_at=FETCHED_AT
    )

    assert lenient.failure_code is not FailureCode.CONTAMINATED
    assert strict.failure_code is FailureCode.CONTAMINATED


def test_the_floor_is_a_knob_and_raising_it_blinds_the_gate() -> None:
    """The other half of the substitution test: a floor above the witness hides it."""
    reading = ok("contaminated-front-page.html")
    item = fixture_item("heatmap", CANONICAL)

    blinded = to_article(
        item, reading, config=ExtractConfig(corroboration_min_words=5_000), fetched_at=FETCHED_AT
    )

    assert blinded.corroborated_word_count is None
    assert blinded.failure_code is not FailureCode.CONTAMINATED


def test_the_headline_match_tolerates_the_punctuation_a_template_changes() -> None:
    """A curly apostrophe in `og:title` against a straight one in the heading.

    The real page does exactly this, and a literal comparison reads it as two
    different articles and loses the only witness that page has.
    """
    page_text = _page_with(
        og_title="America&#8217;s grid, cleared", heading="America's grid, cleared"
    )

    assert corroborated_words(page_text, min_words=100) is not None


# --- The headline: the feed's first, then the page's own --------------------

#: Enough prose that every other refusal declines and the headline is the only
#: question left on the payload.
#: The body every title test shares. It clears `extract.min_source_words`, and
#: that is load-bearing rather than incidental: the committed config rejects a
#: body under the brief floor, and the shape check runs before the headline
#: fallback, so a shorter body would report `too_short` and no title test would
#: reach the branch it was written for. Keep it over the floor when editing.
_PAGE_BODY = (
    "<article>"
    "<p>The regulator cleared the interconnector for 2027, and construction "
    "starts next spring. The link is expected to carry two gigawatts between "
    "the two grids once it is energised.</p>"
    "<p>The developer said the cost estimate has not moved since the last "
    "filing, and that the schedule assumes no further consultation rounds.</p>"
    "<p>Both grid operators have signed the connection agreements, and the "
    "regulator will review the first construction milestone in the autumn. "
    "The developer expects the seabed survey to finish before that review, "
    "and said the route avoids the two protected areas the earlier plan "
    "crossed.</p>"
    "</article>"
)

#: A page headline that carries the two things a cleaner has to take out: a tag
#: and a line break. Built rather than captured, because no committed capture
#: carries either and a test that waits for a publisher to write one is a test
#: that never runs (`CLAUDE.md` section 12). Length is the other thing a page
#: headline can be wrong about, and it is now a refusal rather than a cut, so it
#: has its own constant below and its own tests.
_HOSTILE_HEADLINE = (
    "Interconnector cleared " + "for the 2027 link " * 5 + "<script>alert(1)</script>\nand more"
)

#: 250 characters of ordinary prose: inside a feed headline's bound and outside
#: a page headline's. One string, read down both paths, is what makes the two
#: bounds assertable against each other rather than each against itself.
_LONG_HEADLINE = ("Interconnector cleared for the 2027 link and the operator said so. " * 4)[:250]


def built_page(title: str | None) -> str:
    """A page that names itself, or one that does not."""
    if title is None:
        return f"<html><head></head><body>{_PAGE_BODY}</body></html>"
    escaped = title.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return f"<html><head><title>{escaped}</title></head><body>{_PAGE_BODY}</body></html>"


def planned_with(title: str | None) -> PlannedItem:
    """The same planned item, under whichever headline its feed carried."""
    return ITEM.model_copy(update={"title": title})


def read_page(title: str | None) -> FetchResult:
    """What one successful read of a built page hands the extractor."""
    return FetchResult(FetchOutcome.OK, status=200, body=built_page(title).encode("utf-8"))


def test_the_feed_headline_wins_when_the_feed_carried_one() -> None:
    """The page is asked second, so a page can never displace a headline we were given.

    The order is the control. A page title is the more attacker-controlled of
    the two strings, and this is what keeps it from overwriting the headline a
    source we chose put on the item (Guardrail #11).
    """
    article = to_article(
        planned_with("Interconnector cleared for 2027"),
        read_page("The page says something else entirely"),
        config=ExtractConfig(),
        fetched_at=FETCHED_AT,
    )

    assert article.status is ArticleStatus.OK
    assert article.title == "Interconnector cleared for 2027"
    assert article.title_source is TitleSource.FEED


def test_a_feed_that_named_nothing_publishes_under_the_page_s_own_headline() -> None:
    """The degradation this fixes: the headline was parsed and then thrown away.

    The page had already been fetched and already been parsed for its body. The
    item was refused beside the very string that answers it.
    """
    article = to_article(
        planned_with(None),
        read_page("Interconnector cleared for 2027"),
        config=ExtractConfig(),
        fetched_at=FETCHED_AT,
    )

    assert article.status is ArticleStatus.OK, "the page named it, so there is a headline"
    assert article.title == "Interconnector cleared for 2027"
    assert article.title_source is TitleSource.PAGE


@pytest.mark.parametrize(
    ("headline", "what"),
    [(None, "carried no title element"), ("   ", "carried a title of three spaces")],
    ids=["absent", "whitespace"],
)
def test_an_item_no_one_named_keeps_its_body_for_summarization(
    headline: str | None, what: str
) -> None:
    """A missing source headline does not discard an acceptable article body."""
    article = to_article(
        planned_with(headline),
        read_page(None),
        config=ExtractConfig(),
        fetched_at=FETCHED_AT,
    )

    assert article.status is ArticleStatus.OK, what
    assert article.failure_code is None
    assert article.text
    assert article.title is None
    assert article.title_source is None


def test_a_page_headline_is_cleaned_by_the_rule_a_feed_headline_is_cleaned_by() -> None:
    """One cleaner, not two (Guardrail #5), and the equality is the whole claim.

    `clean_title` is what a feed headline passes through, so asserting the
    published title equals `clean_title` of what the page actually said is the
    same-shape claim stated exactly rather than approximated by three property
    checks. The property checks are here as well, because they name what the
    equality is buying: no tag machinery, one line, and inside the width the
    payload will hold.

    The bound is the caller's and this caller asks for its own, so the equality
    is stated at the page's bound rather than the feed's. That is the whole of
    the difference between the two paths: same function, same sanitizer, same
    whitespace rule, a tighter number and a refusal instead of a cut.
    """
    item = planned_with(None)
    article = to_article(
        item,
        read_page(_HOSTILE_HEADLINE),
        config=ExtractConfig(),
        fetched_at=FETCHED_AT,
    )

    assert article.status is ArticleStatus.OK
    assert article.title == clean_title(
        _HOSTILE_HEADLINE, max_chars=PAGE_TITLE_MAX_CHARS, over_bound="refuse"
    )

    title = article.title
    assert title is not None
    assert "<script>" not in title and "</script>" not in title
    assert title == " ".join(title.split()), "one line, and no run of spaces"
    assert len(title) <= PAGE_TITLE_MAX_CHARS
    assert clean_title(title) == title, "already clean, so the cleaner is a fixed point"

    assert article.item_id == item.item_id, "identity is the plan's, never the page's"
    assert article.url_key == derive_url_key(item.canonical_url)


def test_a_page_headline_past_its_bound_is_refused_rather_than_cut() -> None:
    """The page path's bound, and the thing it refuses to do at it.

    Nothing bounds a page `<title>` but whoever wrote the page, so a title far
    past a headline's length is a payload rather than a headline. Cutting it
    would publish the first 200 characters of whatever it is and call that a
    headline, and would put those 200 characters in front of a model. The
    headline is refused while the body remains available for summarization.
    """
    assert len(_LONG_HEADLINE) == 250, "this headline has to be past the page bound to prove it"
    assert len(_LONG_HEADLINE) > PAGE_TITLE_MAX_CHARS

    article = to_article(
        planned_with(None),
        read_page(_LONG_HEADLINE),
        config=ExtractConfig(),
        fetched_at=FETCHED_AT,
    )

    assert article.status is ArticleStatus.OK
    assert article.failure_code is None
    assert article.text
    assert article.title is None, "refused, so nothing was published under it"
    assert article.title_source is None


def test_the_same_headline_from_a_feed_still_publishes_whole() -> None:
    """The bite proof for the test above: the refusal is the page path's, not the string's.

    Without this, a cleaner that had simply started refusing every long headline
    would pass the refusal test and lose every long feed headline in the
    archive. The same 250 characters arrive down the feed path here and publish
    whole - inside `TITLE_MAX_CHARS`, so there is nothing to cut either.
    """
    article = to_article(
        planned_with(_LONG_HEADLINE),
        read_page(None),
        config=ExtractConfig(),
        fetched_at=FETCHED_AT,
    )

    assert article.status is ArticleStatus.OK
    assert article.title == _LONG_HEADLINE
    assert article.title_source is TitleSource.FEED
    assert len(_LONG_HEADLINE) <= TITLE_MAX_CHARS, "a feed headline is cut at 500, not at 250"


def test_a_page_with_a_blank_headline_keeps_only_its_body() -> None:
    """An empty headline is not a headline, whichever of the two said it."""
    article = to_article(
        planned_with(None),
        read_page("   "),
        config=ExtractConfig(),
        fetched_at=FETCHED_AT,
    )

    assert article.status is ArticleStatus.OK
    assert article.failure_code is None
    assert article.title is None
    assert article.title_source is None
    assert article.text


def test_the_page_is_only_read_for_a_headline_and_never_for_a_body() -> None:
    """The body still comes from `extract_text`, so `EXTRACTOR_VERSION` holds.

    `bare_extraction` can hand back a title beside a body in one pass, but that
    body is not the one `extract` returns and the body is a model input stamped
    by this version. The fallback takes the title and leaves the body alone.
    """
    html = built_page("Interconnector cleared for 2027")

    assert page_headline(html) == "Interconnector cleared for 2027"
    body = extract_text(html)
    assert body is not None
    assert "Interconnector cleared for 2027" not in body, "the headline is not article text"
    assert "two gigawatts" in body


def test_the_headline_read_does_not_go_looking_for_a_date() -> None:
    """A stranger's title may not decide how much runner time we spend.

    trafilatura's default metadata read asks htmldate for a publication date,
    which hands the page's own text to `dateparser` and walks 205 locales
    compiling about 950 regexes. Measured 2026-09-15 on a developer machine /
    Python 3.14.2, trafilatura 2.2.0, one cold call a process: the 121-character
    title below costs 8.9 to 36.7 s that way and 5.9 ms with the date search
    off, and returns the same string either way. On a 4 vCPU runner that is a
    stranger choosing our bill (Guardrail #2), which is why the read passes
    `extensive=False`.

    The bound sits between the two populations with room on both sides. It is a
    tripwire for the date hunt coming back, not a throughput measurement, and it
    can only see a cold one: once a locale has been compiled in this process the
    same regression reads about 109 ms and would pass.
    """
    html = built_page("Interconnector cleared " + "for the 2027 link " * 5 + "and more")

    started = time.monotonic()
    title = page_headline(html)
    took = time.monotonic() - started

    assert title is not None
    assert title.startswith("Interconnector cleared for the 2027 link")
    assert took < 2.0, "the headline read is asking for a publication date again"
