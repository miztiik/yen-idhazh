"""Turn a fetched page into an article payload, or into a recorded failure.

This is the trust boundary, and it is crossed here exactly once. Everything
below this line has already been sanitized; nothing above it may be trusted
(Guardrail #11).

A failure is a state of the payload rather than an absence of it. A dead link,
a paywall, a robots refusal or an extractor that found nothing degrades its own
item, records why, and lets its siblings finish.
"""

from __future__ import annotations

import copy
import json
import re
from collections.abc import Iterator
from http import HTTPStatus
from importlib.metadata import version
from typing import Any, Final, Literal, NamedTuple, TypedDict
from unicodedata import normalize
from urllib.parse import urlsplit

from idhazh.contracts.article import Article, ArticleStatus, TitleSource, UntrustedLine
from idhazh.contracts.base import derive_url_key
from idhazh.contracts.feed_health import FetchOutcome
from idhazh.contracts.item_health import FailureCode
from idhazh.contracts.knobs.extract import ExtractConfig
from idhazh.contracts.run_plan import PlannedItem
from idhazh.contracts.source_form import SourceForm
from idhazh.discover import clean_title
from idhazh.evals.metrics import _SENTENCE_SPLIT
from idhazh.fetch import FetchResult
from idhazh.measured import TOKENS_A_WORD_AT_THE_CUT
from idhazh.sanitize import SANITIZER_VERSION, sanitize

#: Bumped when extraction changes shape. It is a fingerprint input, because a
#: different extractor over the same page is a different input to the model.
#: Metadata does not initialize the parser's optional downloader before logging.
EXTRACTOR_VERSION: Final = f"trafilatura-{version('trafilatura')}-idhazh-5"

#: How long a page's own `<title>` may be and still be a headline. A feed
#: headline is bounded by editorial practice before it reaches us and keeps
#: `discover.TITLE_MAX_CHARS`; a page title is bounded by whoever wrote the
#: page. Past this it is refused rather than cut, because 200 characters of a
#: payload is a nonsense headline and the item is better refused than published
#: under one (Guardrail #11).
PAGE_TITLE_MAX_CHARS: Final = 200

# English averages a little over one token per word. Exact enough to place a
# truncation point deterministically, and it is only a placement: the decoder
# enforces the real budget.
#
# Read off its record rather than written here, so the ratio and its provenance
# cannot drift apart. The record says which vocabulary it belongs to, that it is
# a judgement rather than a measurement, and how to take it properly - none of
# which a bare literal could carry, and all of which a design leaning on it has
# to see (Guardrail #10).
TOKENS_PER_WORD: Final = TOKENS_A_WORD_AT_THE_CUT.value

_DETAIL_MAX: Final = 500
_JSON_LD = re.compile(
    r"<script[^>]+type=[\"']application/ld\+json[\"'][^>]*>(?P<body>.*?)</script>",
    re.IGNORECASE | re.DOTALL,
)
_WORD = re.compile(r"[A-Za-z0-9][A-Za-z0-9'.,-]*")
_NOT_A_LETTER = re.compile(r"[^a-z0-9]+")

#: The JSON-LD `@type` values that name a news article, so a node carrying one
#: is a statement about this article's length. A breadcrumb trail, an
#: organisation or a web page also carries an `articleBody` on some templates
#: and is a statement about something else.
_ARTICLE_LD_TYPES: Final = frozenset(
    {
        "AnalysisNewsArticle",
        "Article",
        "BackgroundNewsArticle",
        "BlogPosting",
        "LiveBlogPosting",
        "NewsArticle",
        "OpinionNewsArticle",
        "ReportageNewsArticle",
        "ReviewNewsArticle",
    }
)
_PLAYER_INTERFACE_XPATH: Final = (
    "//*[contains(concat(' ', normalize-space(@class), ' '), ' o-em-consent ') "
    "or contains(concat(' ', normalize-space(@class), ' '), ' o-em-adblock ')]"
)


def approx_tokens(word_total: int) -> int:
    return int(word_total * TOKENS_PER_WORD)


def words_at_token_cap(cap_tokens: int) -> int:
    """Return the extractor's word boundary for a configured token cap."""
    return int(cap_tokens / TOKENS_PER_WORD)


def truncate_to_tokens(text: str, cap_tokens: int) -> tuple[str, bool, int | None]:
    """Cut on a word boundary, and say so. Never silently drop text."""
    words = text.split()
    allowed = words_at_token_cap(cap_tokens)
    if len(words) <= allowed:
        return text, False, None
    return " ".join(words[:allowed]), True, cap_tokens


def _detail(message: str) -> UntrustedLine:
    return message[:_DETAIL_MAX] or "unspecified failure"


class _ArticleLabels(TypedDict, total=False):
    vertical: str
    section_id: None
    tags: list[str]


def _initial_labels(item: PlannedItem) -> _ArticleLabels:
    if item.vertical is not None:
        return {"vertical": item.vertical}
    return {"section_id": None, "tags": []}


def _failed(
    item: PlannedItem,
    *,
    status: ArticleStatus,
    detail: str,
    fetched_at: str,
    failure_code: FailureCode | None = None,
    source_form: SourceForm = SourceForm.UNKNOWN,
) -> Article:
    return Article(
        version=Article.schema_version(),
        item_id=item.item_id,
        url_key=item.url_key,
        source_url=item.source_url,
        canonical_url=item.canonical_url,
        source_id=item.source_id,
        tier=item.tier,
        source_form=source_form,
        carried_by=item.carried_by,
        rank_score=item.rank_score,
        title=item.title,
        published_at=item.published_at,
        fetched_at=fetched_at,
        status=status,
        failure_code=failure_code,
        failure_detail=_detail(detail),
        extractor_version=EXTRACTOR_VERSION,
        sanitizer_version=SANITIZER_VERSION,
        **_initial_labels(item),
    )


_FAILURE_STATUS: Final[dict[FetchOutcome, ArticleStatus]] = {
    FetchOutcome.ROBOTS_DENIED: ArticleStatus.ROBOTS_DENIED,
    FetchOutcome.BLOCKED: ArticleStatus.ROBOTS_DENIED,
    FetchOutcome.PERMANENT: ArticleStatus.FETCH_FAILED,
    FetchOutcome.TRANSIENT: ArticleStatus.FETCH_FAILED,
}


def extract_text(html: str) -> str | None:
    """Boilerplate removal by a mature library, then our own sanitization.

    Comments and tables are excluded: a comment thread is other people's text
    on someone else's page, and it is the part most likely to be hostile.
    Embedded-player consent and error containers are interface text, not prose.
    """
    import trafilatura

    body = trafilatura.extract(
        html,
        include_comments=False,
        include_tables=False,
        favor_precision=True,
        prune_xpath=_PLAYER_INTERFACE_XPATH,
    )
    if not body:
        return None
    cleaned = sanitize(body)
    return cleaned or None


def page_headline(html: str) -> str | None:
    """The page's own headline, cleaned by the rule a feed headline is cleaned by.

    The page was already parsed for its body and its title was thrown away, so
    an item whose feed carried no headline was refused beside the very string
    that would have answered it.

    It is read through `clean_title`, so it meets the feed title's rules
    exactly: the same sanitizer, the same whitespace rule, one cleaner rather
    than two (Guardrail #5). **The bound is the caller's, and this caller asks
    for a tighter one.** A feed headline is bounded by editorial practice before
    it reaches us; a page `<title>` is bounded by nothing but whoever wrote the
    page, including a page that exists to be crawled. Past
    `PAGE_TITLE_MAX_CHARS` it is a payload rather than a headline, so it is
    refused and the item lands as `no_title` - cutting it would publish the
    first 200 characters of somebody's instruction and call it a headline.

    It stays a value on the payload and never becomes a file path, a shell
    argument or an outbound URL; identity is recomputed from the address, so no
    filename can be steered by it, and every prompt that carries a title puts it
    inside the untrusted fence (Guardrail #11).

    `extensive=False` is the trust boundary, not a speed knob. The default asks
    htmldate for a publication date, which hands the page's own text to
    `dateparser`, which walks 205 locales compiling about 950 regexes - so a
    title a stranger writes decides how much runner time we spend. Measured
    2026-09-15 on a developer machine / Python 3.14.2, trafilatura 2.2.0, one
    cold call a process: a title of one phrase repeated five times, 121
    characters, costs **8.9 to 36.7 s** on the default and **5.9 ms** with the
    date search off - a thousandfold, from 121 bytes an attacker chooses. The
    title returned is identical either way. We never read the date, so the
    cheapest correct call is the one that does not look for one.

    This is a second parse of the same page and the measurement says it has to
    be. `bare_extraction(with_metadata=True)` returns a title beside a body in
    one pass, but that body is not the one `extract` returns - `extract` runs
    the result through `determine_returnstring`, which normalises it to NFC.
    Over the ten committed page fixtures the two bodies agree byte for byte on
    nine, differ by one trailing space on the tenth, and agree on all ten after
    `sanitize`; no fixture carries decomposed characters, so the normalisation
    gap is unmeasured rather than absent. The body is a model input stamped by
    `EXTRACTOR_VERSION`, so moving it would re-derive every cached summary to
    buy a parse - and the one pass would have paid the same date hunt anyway.
    """
    from trafilatura.metadata import extract_metadata

    return clean_title(
        extract_metadata(html, extensive=False).title,
        max_chars=PAGE_TITLE_MAX_CHARS,
        over_bound="refuse",
    )


def _is_pdf(item: PlannedItem) -> bool:
    return urlsplit(item.canonical_url).path.lower().endswith(".pdf")


def _reduced(text: str) -> str:
    """Case-folded and punctuation-free, so two spellings of one headline match."""
    return _NOT_A_LETTER.sub(" ", text.casefold()).strip()


def _in_a_page_of_its_own(tree: Any, node: Any) -> Any:
    """One container, wrapped in a document, because trafilatura reads pages.

    Handed a bare `<article>` the extractor answers with a fraction of what the
    same container yields inside an `<html><body>` - 95 words against 617 on one
    of the four containers of the page this gate was written for. The wrap costs
    two elements and a copy; without it the witness under-reads, quietly, in the
    direction that hides contamination.
    """
    page = tree.makeelement("html", {})
    body = tree.makeelement("body", {})
    page.append(body)
    body.append(copy.deepcopy(node))
    return page


def _named_article(tree: Any) -> Any:
    """Take the first article whose own heading matches the page's `og:title`."""
    declared = tree.xpath("//meta[@property='og:title']/@content")
    wanted = _reduced(str(declared[0])) if declared else ""
    if not wanted:
        return None
    for node in tree.xpath("//article"):
        headings = node.xpath(".//h1 | .//h2")
        if not headings:
            continue
        heading = _reduced(str(headings[0].text_content()))
        if not heading or (heading not in wanted and wanted not in heading):
            continue
        return node
    return None


def _element_text(node: Any) -> str:
    return " ".join(node.itertext())


def _body_key(text: str) -> str:
    return " ".join(sanitize(normalize("NFC", text)).split())


class _PageEvidence(NamedTuple):
    """In-memory text witnesses; only a count and a closed form can leave extraction."""

    article_bodies: tuple[str, ...]
    abstracts: tuple[str, ...]
    container_text: str
    longest_body_words: int

    def corroborated_words(self, *, min_words: int) -> int | None:
        return self.longest_body_words if self.longest_body_words >= min_words else None

    def observed_form(self, body: str) -> SourceForm:
        text = " ".join(body.split())
        articles = {_body_key(witness) for witness in self.article_bodies} - {""}
        # A teaser in the matching container cannot overrule a declared fuller body.
        if articles and (
            text not in articles or any(len(witness) > len(text) for witness in articles)
        ):
            return SourceForm.UNKNOWN
        if any(text == _body_key(abstract) for abstract in self.abstracts):
            return SourceForm.ABSTRACT
        if articles or text == _body_key(self.container_text):
            return SourceForm.ARTICLE
        return SourceForm.UNKNOWN


def _page_evidence(html: str) -> _PageEvidence:
    """Read declared bodies and the matching article container from one page."""
    import trafilatura

    tree = trafilatura.load_html(html)
    if tree is None:
        return _PageEvidence((), (), "", 0)
    for node in tree.xpath("//script | //style | //noscript"):
        if node.getparent() is not None:
            node.drop_tree()

    body_nodes = tree.xpath("//*[@itemprop='articleBody']")
    longest = max((len(str(node.text_content()).split()) for node in body_nodes), default=0)
    article_bodies = [_element_text(node) for node in body_nodes]
    abstracts = [_element_text(node) for node in tree.xpath("//*[@itemprop='abstract']")]
    for node in _json_ld_nodes(html):
        declared = node.get("@type")
        named = declared if isinstance(declared, list) else [declared]
        types = {name for name in named if isinstance(name, str)}
        counts_for_corroboration = not types.isdisjoint(_ARTICLE_LD_TYPES)
        if not counts_for_corroboration and "ScholarlyArticle" not in types:
            continue
        article_body = node.get("articleBody")
        abstract = node.get("abstract")
        if isinstance(article_body, str):
            article_bodies.append(article_body)
            if counts_for_corroboration:
                longest = max(longest, len(article_body.split()))
        if isinstance(abstract, str):
            abstracts.append(abstract)

    container = _named_article(tree)
    if container is None:
        return _PageEvidence(tuple(article_bodies), tuple(abstracts), "", longest)
    body = trafilatura.extract(
        _in_a_page_of_its_own(tree, container),
        include_comments=False,
        include_tables=False,
        favor_precision=True,
    )
    return _PageEvidence(
        tuple(article_bodies),
        tuple(abstracts),
        _element_text(container),
        max(longest, len(str(body or "").split())),
    )


def corroborated_words(html: str, *, min_words: int) -> int | None:
    """How long the page says its own article is, read without the extractor.

    A page usually states its article's length more than once, and every
    statement is the publisher's rather than ours - so each is independent of
    the way our extractor fails. Three witnesses, and the best of them wins:

    1. **The matching container.** Every `<article>`, its first `<h1>` or
       `<h2>`, reduced and compared with `<meta property="og:title">`; where
       either contains the other, that container is the article, and the
       extractor is re-run on it alone.
    2. **JSON-LD `articleBody`**, over the news-article types, nesting included.
    3. **Microdata `articleBody`**.

    A witness under `min_words` is a caption, a teaser or a stub rather than a
    statement about the article, so it does not count; `None` is no witness
    qualifying, which is a page this gate cannot check rather than a page it
    passes. Measured over the 58 re-fetchable pages of one run, 41 carried at
    least one witness - **so the gate is blind on 29 percent of pages**, which
    is a real limit and not a rounding error.

    **A count leaves here and never text.** The strings read are `og:title`, a
    heading and an `articleBody`, all of them a stranger's; each is compared or
    counted in memory and none becomes a path, an argument, a URL or a prompt
    (Guardrail #11).

    **It reads one page and its cost is fixed per item** - no ledger, no
    archive, nothing that grows as the repository does (Guardrail #12).

    It is a second parse of the same markup, after `extract_text`, and a third
    on the minority of items whose feed carried no headline and which therefore
    also call `page_headline`. Measured paired - one extraction and one gate
    call per round, back to back, so machine noise lands on both - median of 60
    rounds on a developer machine, Windows 11 / Python 3.14.2 / trafilatura
    2.2.0, 2026-09-22:

    | page                       | extract | gate    | gate as a share |
    | -------------------------- | ------- | ------- | --------------- |
    | `pages/article.html`, 2 KB | 2.1 ms  | 0.2 ms  | 9 percent       |
    | the 38 KB fixture below    | 49.4 ms | 10.3 ms | 20 percent      |
    | the 349 KB page it came from | 135.2 ms | 30.4 ms | 22 percent    |
    | the largest fixture, 1.1 MB | 112.3 ms | 33.5 ms | 30 percent     |

    So the worst measured case adds 33 ms to an item, and every case is a
    fraction of the extraction standing next to it. **If that ever stops being
    affordable the fix is to parse once and hand the tree down the stage, which
    is a refactor of `to_article_with_source` and its three page readers rather
    than a change here** - named so that the next person has it, not performed,
    because 33 ms does not buy it today.
    """
    return _page_evidence(html).corroborated_words(min_words=min_words)


def is_contaminated(word_total: int, corroborated: int | None, config: ExtractConfig) -> bool:
    """Did we ship several times the article the page says it has?

    A page with no witness is never contaminated here. That is the gate being
    blind rather than the page being clean, and the honest place to say so is
    the coverage figure on `corroborated_words`, not a guess in this branch.
    """
    if corroborated is None or corroborated <= 0:
        return False
    return word_total / corroborated > config.corroboration_ratio_max


def _json_ld_values(value: object) -> list[object]:
    if isinstance(value, list):
        found: list[object] = []
        for item in value:
            found.extend(_json_ld_values(item))
        return found
    if isinstance(value, dict):
        found = [value]
        for child in value.values():
            found.extend(_json_ld_values(child))
        return found
    return []


def _is_false(value: object) -> bool:
    return value is False or (isinstance(value, str) and value.strip().lower() == "false")


def _json_ld_nodes(html: str) -> Iterator[dict[str, Any]]:
    for match in _JSON_LD.finditer(html):
        try:
            payload = json.loads(match.group("body"))
        except json.JSONDecodeError:
            continue
        yield from (node for node in _json_ld_values(payload) if isinstance(node, dict))


def declares_paywall(html: str) -> bool:
    """Read publisher-declared JSON-LD paywall markup."""
    return any(_is_false(node.get("isAccessibleForFree")) for node in _json_ld_nodes(html))


def _marker_paywall(html: str, markers: list[str]) -> bool:
    normalized = re.sub(r"\s+", " ", html).lower()
    compact = re.sub(r"\s+", "", html).lower()
    return any(marker.lower() in normalized or marker.lower() in compact for marker in markers)


PaywallEvidence = Literal["json-ld", "configured-marker", "none"]


def paywall_evidence(html: str, config: ExtractConfig) -> PaywallEvidence:
    """Name the paywall signal present in one fetched page."""
    if declares_paywall(html):
        return "json-ld"
    if _marker_paywall(html, config.paywall_markers):
        return "configured-marker"
    return "none"


def is_paywalled(html: str, config: ExtractConfig) -> bool:
    """Paywall detection is deterministic, with JSON-LD first."""
    return paywall_evidence(html, config) != "none"


def prose_sentence_count(text: str, *, min_words: int) -> int:
    """Count sentences that have enough words to be prose."""
    return sum(
        1 for sentence in _SENTENCE_SPLIT.split(text) if len(_WORD.findall(sentence)) >= min_words
    )


def is_not_prose(text: str, config: ExtractConfig) -> bool:
    if (
        prose_sentence_count(text, min_words=config.prose_sentence_words_min)
        < config.prose_sentence_min
    ):
        return True
    lines = _lines(text)
    if len(lines) < config.prose_line_count_min:
        return False
    prose_lines = sum(
        1 for line in lines if len(_WORD.findall(line)) >= config.prose_sentence_words_min
    )
    return prose_lines / len(lines) < config.prose_line_ratio_min


def _lines(text: str) -> list[str]:
    return [line.strip() for line in text.splitlines() if line.strip()]


class Extracted(NamedTuple):
    """The payload, and the body it was cut from.

    `source_text` is the sanitized article before `truncation_cap_tokens` cut
    it. It is never persisted and never republished (Guardrail #1): it exists so the
    work stage can score the summary against the whole article in the same
    process that produced it. Empty whenever there was no body to keep.
    """

    article: Article
    source_text: str


def to_article(
    item: PlannedItem,
    result: FetchResult,
    *,
    config: ExtractConfig,
    fetched_at: str,
    seen_elsewhere: set[str] | None = None,
) -> Article:
    """One planned item plus one fetch outcome becomes exactly one payload."""
    return to_article_with_source(
        item, result, config=config, fetched_at=fetched_at, seen_elsewhere=seen_elsewhere
    ).article


def to_article_with_source(
    item: PlannedItem,
    result: FetchResult,
    *,
    config: ExtractConfig,
    fetched_at: str,
    seen_elsewhere: set[str] | None = None,
) -> Extracted:
    """The payload, plus the untruncated body that only lives in this process."""
    if item.url_key != derive_url_key(item.canonical_url):
        raise ValueError("a planned item arrived with an identity it does not own")

    if not result.ok:
        return Extracted(
            _failed(
                item,
                status=_FAILURE_STATUS[result.outcome],
                detail=result.detail or result.outcome.value,
                fetched_at=fetched_at,
            ),
            "",
        )

    if _is_pdf(item):
        return Extracted(
            _failed(
                item,
                status=ArticleStatus.EXTRACT_FAILED,
                detail="feed item is an unsupported PDF",
                fetched_at=fetched_at,
                failure_code=FailureCode.UNSUPPORTED_FORM,
            ),
            "",
        )

    html = result.body.decode("utf-8", errors="replace")
    if is_paywalled(html, config):
        return Extracted(
            _failed(
                item,
                status=ArticleStatus.EXTRACT_FAILED,
                detail="publisher declared a paywall",
                fetched_at=fetched_at,
                failure_code=FailureCode.PAYWALLED,
            ),
            "",
        )

    body = extract_text(html)
    if body is None:
        return Extracted(
            _failed(
                item,
                status=ArticleStatus.EXTRACT_FAILED,
                detail="extractor found no article text",
                fetched_at=fetched_at,
                failure_code=FailureCode.NO_TEXT,
            ),
            "",
        )

    text, truncated, cut_at = truncate_to_tokens(body, config.truncation_cap_tokens)
    total_words = len(body.split())
    evidence = _page_evidence(html)
    corroborated = evidence.corroborated_words(min_words=config.corroboration_min_words)
    source_form = (
        SourceForm.UNKNOWN
        if result.body_truncated or result.status == HTTPStatus.PARTIAL_CONTENT
        else evidence.observed_form(body)
    )
    signal_code: FailureCode | None = None
    ratio = boilerplate_ratio(_lines(body), seen_elsewhere or set())
    # Contamination is read first of the four, on two counts. It is the only one
    # that makes an item MORE expensive downstream - the others describe text we
    # got too little of, this one describes several articles we now pay the model
    # to read. And it is the most specific account of what went wrong: a
    # contaminated page frequently trips `not_prose` as well, and recording that
    # instead sends an operator to the extractor's shape rules when the answer is
    # in the page's own markup.
    if is_contaminated(total_words, corroborated, config):
        signal_code = FailureCode.CONTAMINATED
    elif ratio > config.boilerplate_ratio_max:
        signal_code = FailureCode.BOILERPLATE
    elif is_not_prose(body, config):
        signal_code = FailureCode.NOT_PROSE
    elif total_words < config.min_source_words:
        signal_code = FailureCode.TOO_SHORT

    if signal_code is FailureCode.CONTAMINATED and config.reject_contaminated:
        return Extracted(
            _failed(
                item,
                status=ArticleStatus.EXTRACT_FAILED,
                detail="extracted text is far longer than the page says its article is",
                fetched_at=fetched_at,
                failure_code=FailureCode.CONTAMINATED,
                source_form=source_form,
            ),
            "",
        )
    if signal_code is FailureCode.BOILERPLATE and config.reject_boilerplate:
        return Extracted(
            _failed(
                item,
                status=ArticleStatus.EXTRACT_FAILED,
                detail="extracted text is mostly sibling boilerplate",
                fetched_at=fetched_at,
                failure_code=FailureCode.BOILERPLATE,
                source_form=source_form,
            ),
            "",
        )
    if signal_code is FailureCode.NOT_PROSE and config.reject_not_prose:
        return Extracted(
            _failed(
                item,
                status=ArticleStatus.EXTRACT_FAILED,
                detail="extracted text does not match prose shape",
                fetched_at=fetched_at,
                failure_code=FailureCode.NOT_PROSE,
                source_form=source_form,
            ),
            "",
        )
    # Completeness changes only the length refusal, not the recorded signal.
    if (
        signal_code is FailureCode.TOO_SHORT
        and config.reject_too_short
        and source_form is SourceForm.UNKNOWN
    ):
        return Extracted(
            _failed(
                item,
                status=ArticleStatus.EXTRACT_FAILED,
                detail="extracted text is shorter than the brief floor",
                fetched_at=fetched_at,
                failure_code=FailureCode.TOO_SHORT,
            ),
            "",
        )

    # The feed's headline first, then the page's own. Order is the control here:
    # the page is the more attacker-controlled of the two strings, so it is read
    # only when the source we chose said nothing, and it can never displace a
    # headline we were given (Guardrail #11).
    #
    # An absent source headline does not block the summary's generated title.
    title = item.title if (item.title or "").strip() else None
    title_source = TitleSource.FEED if title is not None else None
    if title is None:
        title = page_headline(html)
        title_source = TitleSource.PAGE if title is not None else None
    return Extracted(
        Article(
            version=Article.schema_version(),
            item_id=item.item_id,
            url_key=item.url_key,
            source_url=item.source_url,
            canonical_url=item.canonical_url,
            source_id=item.source_id,
            tier=item.tier,
            source_form=source_form,
            carried_by=item.carried_by,
            rank_score=item.rank_score,
            title=title,
            title_source=title_source,
            text=text,
            word_count=len(text.split()),
            source_word_count=total_words,
            corroborated_word_count=corroborated,
            token_count=approx_tokens(len(text.split())),
            brief=(
                source_form is SourceForm.ABSTRACT
                or total_words < config.min_source_words
                or signal_code is not None
            ),
            truncated=truncated,
            truncated_at_tokens=cut_at,
            published_at=item.published_at,
            fetched_at=fetched_at,
            status=ArticleStatus.OK,
            failure_code=signal_code,
            extractor_version=EXTRACTOR_VERSION,
            sanitizer_version=SANITIZER_VERSION,
            **_initial_labels(item),
        ),
        body,
    )


def boilerplate_ratio(lines: list[str], seen_elsewhere: set[str]) -> float:
    """Share of an item's lines that also appear on sibling items from the same host.

    **Nothing supplies `seen_elsewhere`, so this returns 0.0 on every page.** A
    ledger that fed it shipped on 2026-09-17 and was reverted the same day: over
    one full run it moved the signal exactly zero times, against 12,917 committed
    item-health rows carrying no `boilerplate` cell at all. Comparing a page to
    its siblings is still the right idea and a bad page is still perfectly
    faithful to the furniture it was handed - but the comparison has to earn its
    keep before it is built again, and last time it did not.
    """
    meaningful = [line for line in lines if line.strip()]
    if not meaningful:
        return 0.0
    shared = sum(1 for line in meaningful if line.strip() in seen_elsewhere)
    return shared / len(meaningful)
