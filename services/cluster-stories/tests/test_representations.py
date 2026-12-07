"""Do configured sentence arms preserve source evidence and account every required vector?"""

import hashlib
import json
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from threading import Thread
from typing import Any

import pytest
from pydantic import ValidationError
from text_analysis.declare_api_contracts import (
    ANALYZE_TEXT_PATH,
    AnalysisResult,
    EvidenceSpan,
    FeatureResult,
    ModelIdentity,
    RelationRecord,
    RelationsData,
    SentencesData,
    SentenceSpan,
)
from text_encoder.declare_contracts import (
    EncoderIdentity,
    EncodeTextsRequest,
    EncodeTextsResult,
    TextResult,
    Vector,
    Work,
)
from text_encoder.declare_contracts import (
    Settings as EncoderSettings,
)
from text_encoder.declare_contracts import (
    Skip as EncoderSkip,
)
from text_encoder.load_preset import load_settings as load_encoder_settings

from cluster_stories.declare_contracts import Article, ArticleWindow, Placement, Recipe
from cluster_stories.declare_representation_contracts import (
    Representation,
    RepresentationFailure,
    SentenceSettings,
)
from cluster_stories.load_settings import identify_recipe, load_recipe, load_settings
from cluster_stories.read_sentence_evidence import SentenceEvidence, SpacySentenceReader
from cluster_stories.represent_articles import represent_articles
from cluster_stories.select_sentence_inputs import (
    corpus_distinctiveness,
    mean_sentence_vectors,
    select_sentence_inputs,
    validate_sentence_evidence,
)

ROOT = Path(__file__).resolve().parents[3]
NOW = datetime(2026, 12, 6, 13, tzinfo=UTC)
SUMMARY = "Background remains unclear. The bank did not cut rates by 25 percent."
FIRST = "Background remains unclear."
SECOND = "The bank did not cut rates by 25 percent."


def recipe_for(arm: Representation) -> Recipe:
    settings = load_settings(ROOT / "config/cluster-stories/settings.json")
    original = load_recipe(ROOT, settings)
    return Recipe.model_validate(
        original.model_dump()
        | {
            "version": "2026-12-07",
            "representation": arm,
            "changelog": (
                {"version": "2026-12-07", "change": "Compare bounded sentence representations."},
            ),
        }
    )


def window(*summaries: str) -> ArticleWindow:
    return ArticleWindow(
        date=NOW.date(),
        cutoff=NOW,
        articles=tuple(
            Placement(
                day=NOW.date(),
                article=Article.model_validate_json(
                    json.dumps(
                        {
                            "item_id": f"world-{index:02}",
                            "vertical": "world",
                            "source_url": f"https://example.test/{index}",
                            "source_id": "feed",
                            "source_name": "News",
                            "title": "Bank decision",
                            "summary": summary,
                            "published_at": "2026-12-06T12:00:00Z",
                            "time_source": "feed",
                            "band": "high",
                            "truncated": False,
                            "rank_score": 1.0,
                            "introduced_by_run": 1,
                        }
                    )
                ),
            )
            for index, summary in enumerate(summaries)
        ),
    )


def evidence(*sentences: str, event_index: int | None = None) -> SentenceEvidence:
    source = " ".join(sentences)
    spans: list[SentenceSpan] = []
    offset = 0
    for index, text in enumerate(sentences):
        spans.append(
            SentenceSpan(
                text=text, start_char=offset, end_char=offset + len(text), sentence_index=index
            )
        )
        offset += len(text) + 1
    relations: tuple[RelationRecord, ...] = ()
    if event_index is not None:
        sentence = spans[event_index]
        action_start = source.index("cut", sentence.start_char)
        actor_start = source.index("bank", sentence.start_char)
        relations = (
            RelationRecord(
                sentence_index=event_index,
                action=EvidenceSpan(
                    text="cut",
                    start_char=action_start,
                    end_char=action_start + len("cut"),
                    sentence_index=event_index,
                ),
                actors=(
                    EvidenceSpan(
                        text="bank",
                        start_char=actor_start,
                        end_char=actor_start + len("bank"),
                        sentence_index=event_index,
                    ),
                ),
                objects=(),
                times=(),
                places=(),
            ),
        )
    return SentenceEvidence(sentences=tuple(spans), relations=relations)


class RecordedSentenceReader:
    """Replay native typed analysis replies at the external service boundary."""

    def __init__(self, responses: dict[str, SentenceEvidence]) -> None:
        self.responses = responses
        self.requests: list[tuple[str, bool]] = []

    def analyze(self, text: str, *, relations: bool, timeout_ms: float) -> SentenceEvidence:
        assert timeout_ms > 0
        self.requests.append((text, relations))
        return self.responses[text]


class RecordedEncoder:
    """Replay ordered native position replies without replacing representation logic."""

    def __init__(self, positions: tuple[TextResult, ...], *, batch_size: int = 2) -> None:
        self.settings: EncoderSettings = load_encoder_settings(
            ROOT / "config/text-encoder/settings.json"
        ).model_copy(update={"max_texts": batch_size})
        self.positions = positions
        self.requests: list[str] = []

    def encode(
        self, request: EncodeTextsRequest, *, timeout_ms: float | None = None
    ) -> EncodeTextsResult:
        assert timeout_ms is not None and timeout_ms > 0
        offset = len(self.requests)
        results = self.positions[offset : offset + len(request.texts)]
        self.requests.extend(request.texts)
        encoded = [one for one in results if isinstance(one, Vector)]
        return EncodeTextsResult(
            encoder=EncoderIdentity(
                model_id="recorded-native",
                revision="frozen",
                preset_sha256="a" * 64,
                runtime="onnx-replay",
                dimensions=2,
                max_tokens=32,
            ),
            results=results,
            work=Work(
                tokens_in=sum(one.tokens_in for one in encoded),
                successful_texts=len(encoded),
                forwards=len(encoded),
                model_seconds=float(len(encoded)),
                elapsed_ms=float(len(request.texts)),
                skips=len(results) - len(encoded),
            ),
        )


def vector(x: float = 1.0, y: float = 0.0) -> Vector:
    return Vector(tokens_in=4, vector=(x, y))


def test_existing_recipe_keeps_identity_and_full_text_order() -> None:
    settings = load_settings(ROOT / "config/cluster-stories/settings.json")
    recipe = load_recipe(ROOT, settings)
    original = json.loads((ROOT / settings.recipe_file).read_text())
    original["policy"] = recipe.policy.model_dump(mode="json")
    original["draw"] = recipe.draw.model_dump(mode="json")
    assert recipe.representation == "headline-summary"
    original_recipe_json = json.dumps(original, separators=(",", ":"))
    assert (
        identify_recipe(ROOT, recipe).recipe_sha256
        == hashlib.sha256(original_recipe_json.encode()).hexdigest()
    )
    encoder = RecordedEncoder((vector(), vector(), vector(), vector()))
    represented = represent_articles(window(SUMMARY, FIRST), recipe, settings, encoder)
    assert encoder.requests == [
        f"Bank decision. {SUMMARY}",
        f"Bank decision. {FIRST}",
        "Bank decision",
        "Bank decision",
    ]
    assert represented.accounting is not None
    assert represented.accounting.completed_articles == 2
    assert represented.accounting.work.forwards == 4
    assert represented.accounting.work.tokens_in == 16
    assert represented.accounting.required_sentences == 0
    with pytest.raises(ValidationError, match="dated version"):
        Recipe.model_validate(recipe.model_dump() | {"representation": "plain-lead"})
    with pytest.raises(ValidationError):
        Recipe.model_validate(recipe.model_dump() | {"time_weight": 0.1})


def test_event_uses_original_sentence_with_negation_figures_and_headline() -> None:
    native = evidence(FIRST, SECOND, event_index=1)
    settings = load_settings(ROOT / "config/cluster-stories/settings.json")
    encoder = RecordedEncoder((vector(), vector()))
    reader = RecordedSentenceReader({SUMMARY: native})
    represented = represent_articles(
        window(SUMMARY), recipe_for("event-sentence"), settings, encoder, sentence_reader=reader
    )
    assert encoder.requests == [f"Bank decision. {SECOND}", "Bank decision"]
    assert reader.requests == [(SUMMARY, True)]
    assert represented.accounting is not None
    assert represented.accounting.plain_lead_fallbacks == 0
    lead = select_sentence_inputs(
        "Bank decision", SUMMARY, native, "plain-lead", SentenceSettings(), {}
    )
    assert lead.texts == (f"Bank decision. {FIRST}",)
    fallback = select_sentence_inputs(
        "Bank decision", SUMMARY, evidence(FIRST, SECOND), "event-sentence", SentenceSettings(), {}
    )
    assert fallback.texts == lead.texts and fallback.fallback
    fallback_window = represent_articles(
        window(SUMMARY),
        recipe_for("event-sentence"),
        settings,
        RecordedEncoder((vector(), vector())),
        sentence_reader=RecordedSentenceReader({SUMMARY: evidence(FIRST, SECOND)}),
    )
    assert fallback_window.accounting is not None
    assert fallback_window.accounting.plain_lead_fallbacks == 1
    last = "The bank did not cut rates by 50 percent."
    both = evidence(FIRST, SECOND, last, event_index=1)
    later = evidence(FIRST, SECOND, last, event_index=2)
    earliest = select_sentence_inputs(
        "Bank decision",
        f"{SUMMARY} {last}",
        SentenceEvidence(both.sentences, (*later.relations, *both.relations)),
        "event-sentence",
        SentenceSettings(),
        {},
    )
    assert earliest.texts == (f"Bank decision. {SECOND}",)


@pytest.mark.parametrize(
    "bad_part", ["sentence", "actor", "action", "outside", "index", "gap", "tail"]
)
def test_invalid_original_spans_refuse_instead_of_falling_back(bad_part: str) -> None:
    native = evidence(FIRST, SECOND, event_index=1)
    sentences = native.sentences
    relations = native.relations
    if bad_part == "sentence":
        sentences = (sentences[0].model_copy(update={"text": "invented"}), sentences[1])
    elif bad_part == "actor":
        relations = (
            relations[0].model_copy(
                update={"actors": (relations[0].actors[0].model_copy(update={"text": "invented"}),)}
            ),
        )
    elif bad_part == "action":
        relations = (
            relations[0].model_copy(
                update={"action": relations[0].action.model_copy(update={"end_char": 999})}
            ),
        )
    elif bad_part == "outside":
        relations = (
            relations[0].model_copy(
                update={
                    "action": EvidenceSpan(
                        text=FIRST,
                        start_char=0,
                        end_char=len(FIRST),
                        sentence_index=1,
                    )
                }
            ),
        )
    elif bad_part == "index":
        sentences = (sentences[0], sentences[1].model_copy(update={"sentence_index": 2}))
    elif bad_part == "gap":
        sentences = sentences[1:]
    else:
        sentences = sentences[:1]
    with pytest.raises(RepresentationFailure) as failure:
        select_sentence_inputs(
            "Bank decision",
            SUMMARY,
            SentenceEvidence(sentences, relations),
            "event-sentence",
            SentenceSettings(),
            {},
        )
    assert failure.value.code == "INVALID_SPANS"


def test_sentence_mean_requires_all_positions_and_accounts_repeat_work() -> None:
    settings = load_settings(ROOT / "config/cluster-stories/settings.json")
    refused = EncoderSkip(code="TOKEN_LIMIT", tokens_in=33)
    encoder = RecordedEncoder((vector(), refused, vector(), vector(), vector()))
    reader = RecordedSentenceReader({SUMMARY: evidence(FIRST, SECOND), FIRST: evidence(FIRST)})
    represented = represent_articles(
        window(SUMMARY, FIRST),
        recipe_for("sentence-mean"),
        settings,
        encoder,
        sentence_reader=reader,
    )
    assert [one.article.item_id for one in represented.articles] == ["world-01"]
    assert "world-00" not in represented.full_vectors
    assert represented.accounting is not None
    assert represented.accounting.completed_articles == 1
    assert represented.accounting.required_texts == 5
    assert represented.accounting.required_sentences == 3
    assert represented.accounting.skipped_sentences == 1
    assert represented.accounting.work.tokens_in == 16
    assert represented.accounting.work.forwards == 4
    assert represented.skips[0].code == "TOKEN_LIMIT"
    retried = represent_articles(
        window(SUMMARY, FIRST),
        recipe_for("sentence-mean"),
        settings,
        RecordedEncoder((vector(), vector(0.0, 1.0), vector(), vector(), vector())),
        sentence_reader=reader,
    )
    assert retried.full_vectors["world-00"] == (0.5, 0.5)
    assert retried.accounting is not None and retried.accounting.completed_articles == 2
    assert retried.accounting.work.forwards == 5
    title_failed = represent_articles(
        window(FIRST),
        recipe_for("sentence-mean"),
        settings,
        RecordedEncoder((vector(), refused)),
        sentence_reader=reader,
    )
    assert title_failed.accounting is not None
    assert title_failed.accounting.completed_articles == 0
    assert title_failed.accounting.skipped_sentences == 0


def test_distinctive_mean_uses_only_eligible_corpus_and_ignores_clocks() -> None:
    source = "Common policy holds. Rare rocket launches."
    other = "Common policy holds."
    settings = load_settings(ROOT / "config/cluster-stories/settings.json")
    recipe = recipe_for("distinctive-sentence-mean")
    reader = RecordedSentenceReader(
        {
            source: evidence("Common policy holds.", "Rare rocket launches."),
            other: evidence(other),
        }
    )
    request = window(source, other, "Rare rocket launches.")
    expired = request.articles[-1].model_copy(
        update={
            "article": request.articles[-1].article.model_copy(
                update={"published_at": "2026-12-01T12:00:00Z"}
            )
        }
    )
    request = request.model_copy(update={"articles": (*request.articles[:-1], expired)})
    positions = (vector(), vector(0.0, 1.0), vector(), vector(), vector())
    represented = represent_articles(
        request, recipe, settings, RecordedEncoder(positions), sentence_reader=reader
    )
    weights = select_sentence_inputs(
        "Bank decision",
        source,
        reader.responses[source],
        recipe.representation,
        recipe.sentences,
        corpus_distinctiveness([source, other], recipe.sentences),
    ).weights
    assert weights[1] > weights[0]
    assert represented.full_vectors["world-00"] == pytest.approx(
        mean_sentence_vectors([(1.0, 0.0), (0.0, 1.0)], weights)
    )
    assert all(text != expired.article.summary for text, _ in reader.requests)
    later = request.model_copy(update={"cutoff": NOW + timedelta(minutes=1)})
    changed_clock = represent_articles(
        later, recipe, settings, RecordedEncoder(positions), sentence_reader=reader
    )
    assert changed_clock.full_vectors == represented.full_vectors
    zero_boost = recipe.sentences.model_copy(update={"distinctive_term_weight": 0.0})
    unweighted = select_sentence_inputs(
        "Bank decision",
        source,
        reader.responses[source],
        recipe.representation,
        zero_boost,
        corpus_distinctiveness([source, other], zero_boost),
    )
    assert mean_sentence_vectors([(1.0, 0.0), (0.0, 1.0)], unweighted.weights) == (0.5, 0.5)
    with pytest.raises(ValueError, match="nonzero"):
        mean_sentence_vectors([(1.0, 0.0), (-1.0, 0.0)], (1.0, 1.0))


def test_sentence_and_text_bounds_refuse_before_encoding() -> None:
    settings = load_settings(ROOT / "config/cluster-stories/settings.json")
    recipe = recipe_for("sentence-mean")
    encoder = RecordedEncoder((vector(), vector(), vector()))
    reader = RecordedSentenceReader({SUMMARY: evidence(FIRST, SECOND)})
    with pytest.raises(ValueError, match="work bound"):
        represent_articles(
            window(SUMMARY),
            recipe,
            settings.model_copy(update={"max_work_texts": 2}),
            encoder,
            sentence_reader=reader,
        )
    assert encoder.requests == []
    with pytest.raises(RepresentationFailure) as failure:
        validate_sentence_evidence(
            SUMMARY,
            evidence(FIRST, SECOND),
            recipe.sentences.model_copy(update={"max_sentences_per_article": 1}),
        )
    assert failure.value.code == "SENTENCE_LIMIT"
    with pytest.raises(TimeoutError):
        represent_articles(
            window(SUMMARY), recipe, settings, encoder, sentence_reader=reader, deadline=0.0
        )


def native_reply(with_relations: bool = True) -> bytes:
    native = evidence(FIRST, SECOND, event_index=1)
    features = (
        FeatureResult(
            feature="sentences",
            status="complete",
            data=SentencesData(sentences=native.sentences),
            error=None,
        ),
    )
    if with_relations:
        features += (
            FeatureResult(
                feature="relations",
                status="complete",
                data=RelationsData(relations=native.relations),
                error=None,
            ),
        )
    return (
        AnalysisResult(
            status="complete",
            language="en",
            model=ModelIdentity(
                profile="sm",
                package="en_core_web_sm",
                model_version="3.8.0",
                spacy_version="3.8.18",
            ),
            features=features,
        )
        .model_dump_json()
        .encode()
    )


@contextmanager
def native_server(
    body: bytes, status: int = 200
) -> Iterator[tuple[str, list[tuple[str, dict[str, Any]]]]]:
    received: list[tuple[str, dict[str, Any]]] = []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            received.append(
                (self.path, json.loads(self.rfile.read(int(self.headers["content-length"]))))
            )
            self.send_response(status)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, format: str, *args: Any) -> None:
            return None

    server = HTTPServer(("127.0.0.1", 0), Handler)
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}", received
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


def test_native_spacy_reader_preserves_exact_request_and_typed_evidence() -> None:
    with native_server(native_reply()) as (address, received):
        settings = SentenceSettings.model_validate({"analysis": {"base_url": address}})
        reader = SpacySentenceReader(settings)
        actual = reader.analyze(SUMMARY, relations=True, timeout_ms=2000.0)
    assert actual == evidence(FIRST, SECOND, event_index=1)
    assert received == [
        (
            ANALYZE_TEXT_PATH,
            {"text": SUMMARY, "language": "en", "features": ["sentences", "relations"]},
        )
    ]


@pytest.mark.parametrize("failure", ["refused", "redirect", "malformed", "features", "bound"])
def test_native_analysis_failure_is_never_a_plain_lead_fallback(failure: str) -> None:
    body = native_reply(with_relations=failure != "features")
    status = 503 if failure == "refused" else 307 if failure == "redirect" else 200
    if failure == "malformed":
        body = b"{}"
    with native_server(body, status) as (address, received):
        settings = SentenceSettings.model_validate(
            {
                "analysis": {"base_url": address},
                "max_response_bytes": 1 if failure == "bound" else 2_000_000,
            }
        )
        with pytest.raises(RepresentationFailure) as refused:
            SpacySentenceReader(settings).analyze(SUMMARY, relations=True, timeout_ms=2000.0)
    assert refused.value.code == "ANALYSIS_FAILED"
    assert len(received) == 1
