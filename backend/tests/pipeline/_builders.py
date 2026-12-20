"""Which recorded inputs do the Python contract, evaluation and replay tests share?"""

from __future__ import annotations

import json
from collections.abc import Callable, Iterable, Iterator
from contextlib import AbstractContextManager, contextmanager
from typing import Any, Final

from support.analysis_service import RecordedAnalysis, Span, first_of, pointed_at
from support.paths import CONTRACT_FIXTURES_DIR, FIXTURES_DIR, read_text

from idhazh import config
from idhazh.contracts.article import Article
from idhazh.contracts.base import derive_url_key
from idhazh.contracts.eval_row import EvalRow
from idhazh.contracts.feed_health import FetchOutcome
from idhazh.contracts.item_health import TimeSource
from idhazh.contracts.knobs.evaluation import EvaluationConfig
from idhazh.contracts.run_plan import PlannedItem, RunPlan
from idhazh.contracts.summary import Summary
from idhazh.evals.score import to_eval_row
from idhazh.fetch import FetchResult

FULL_TEXT = (
    "Example Lab released a smaller model on Friday, claiming a 34 percent lower cost per "
    "million tokens and 2.1 times the throughput of the model it replaces on commodity "
    "processors. The weights are published under a permissive licence. The company did not "
    "say when the model being replaced will be retired."
)


def article() -> Article:
    return Article.from_json(read_text(CONTRACT_FIXTURES_DIR / "article" / "ok.json"))


def summary() -> Summary:
    return Summary.from_json(read_text(CONTRACT_FIXTURES_DIR / "summary" / "ok.json"))


_RECORDED_SELECTION: Final = (
    ("blog.example-lab.org/2026/08/model-release", "lab-blog", 1,
     "Example Lab releases a smaller model", "2026-08-21T06:00:00Z", 3.4),
    ("blog.example-lab.org/2026/08/decoding-notes", "lab-blog", 1,
     "Notes on decoding throughput", "2026-08-20T09:30:00Z", 1.0),
    ("blog.example-lab.org/2026/08/supply-agreement", "lab-blog", 1,
     "Northwind Atomics signs a supply agreement", "2026-08-21T07:15:00Z", 1.0),
    ("trade.example-press.net/2026/08/reactor-analysis", "trade-press", 2,
     "Analysts weigh the reactor order", "2026-08-21T08:20:00Z", 0.6),
    ("community.example.org/t/four-cores", "community", 3,
     "Running the new weights on four cores", "2026-08-21T09:05:00Z", 0.3),
)


def plan(*, item_count: int | None = None) -> RunPlan:
    """The recorded day's selection, optionally limited to the items a test needs."""
    items = []
    for number, (address, feed, tier, title, published, score) in enumerate(
        _RECORDED_SELECTION, start=1
    ):
        url = f"https://{address}"
        items.append(PlannedItem(
            item_id=f"article-{number:016d}", url_key=derive_url_key(url), canonical_url=url,
            source_id=feed, tier=tier, title=title, published_at=published,
            time_source=TimeSource.FEED, rank_score=score,
        ))
    if item_count is not None:
        assert 0 < item_count <= len(items), "the recorded selection must supply every requested item"
        items = items[:item_count]
    return RunPlan(
        date="2026-08-21", run_id="2026-08-21-1", generated_at="2026-08-21T06:00:04Z",
        rank_version="selected-articles-2026-12-11", shards=1, items=items,
    )


def row(**overrides: object) -> EvalRow:
    item = plan().items[0]
    built = to_eval_row(
        item=item,
        article=article(),
        summary=summary(),
        full_text=FULL_TEXT,
        premise=FULL_TEXT,
        hhem=0.91,
        hhem_full=0.89,
        config=EvaluationConfig(),
        date="2026-08-21",
        run_id="2026-08-21-1",
        scorer_version="hhem-2.1-open@aaaaaaaa;weights-bbbbbbbb;metrics-1;bands=0.80/0.50",
        scored_at="2026-08-21T06:18:02Z",
    )
    return built.model_copy(update=overrides) if overrides else built


DRAWS_SUMMARIZE_AND_PLAN: Final = (
    FIXTURES_DIR / "completions" / "summarize-and-plan" / "wind-summary-and-plan.json"
)

WIND_COUNTRIES: Final = ("Denmark", "Germany", "Poland", "Ireland")


@contextmanager
def with_an_analysis_service(
    settings: config.Settings, spans_of: Callable[[str], Iterable[Span]] | None = None,
) -> Iterator[config.Settings]:
    with RecordedAnalysis(spans_of) as service:
        yield pointed_at(settings, service.base_url)


def finding_the_wind_countries(
    settings: config.Settings,
) -> AbstractContextManager[config.Settings]:
    return with_an_analysis_service(settings, first_of("ORG", *WIND_COUNTRIES))


DEFAULT_CLASSIFICATION: Final[dict[str, Any]] = {
    "article_kind": "report",
    "sentiment": "neutral",
    "stances": {
        "stance-on-change": "not-applicable",
        "stance-on-economic-power": "not-applicable",
        "stance-on-state-power": "not-applicable",
        "stance-on-borders": "not-applicable",
        "stance-on-personal-sphere": "not-applicable",
    },
}


def split_two_turn_replies(
    raw_bytes: bytes, *, classification: dict[str, Any] | None = None,
) -> tuple[bytes, bytes]:
    """Split a recorded combined reply into its summary and visual replies."""
    envelope = json.loads(raw_bytes)
    cls_payload = DEFAULT_CLASSIFICATION if classification is None else classification
    if "choices" in envelope:
        content = json.loads(envelope["choices"][0]["message"]["content"])
        turn1 = json.loads(raw_bytes)
        turn1["choices"][0]["message"]["content"] = json.dumps(
            {**content["summary"], "classification": cls_payload}
        )
        turn2 = json.loads(raw_bytes)
        visual_payload: dict[str, Any] = {"visual": content.get("visual")}
        if "model_reason" in content:
            visual_payload["model_reason"] = content["model_reason"]
        turn2["choices"][0]["message"]["content"] = json.dumps(visual_payload)
        return json.dumps(turn1).encode("utf-8"), json.dumps(turn2).encode("utf-8")
    content = json.loads(envelope["content"])
    turn1 = dict(envelope, content=json.dumps({**content["summary"], "classification": cls_payload}))
    visual_payload = {"visual": content.get("visual")}
    if "model_reason" in content:
        visual_payload["model_reason"] = content["model_reason"]
    turn2 = dict(envelope, content=json.dumps(visual_payload))
    return json.dumps(turn1).encode("utf-8"), json.dumps(turn2).encode("utf-8")


def declining_wind_replies() -> tuple[bytes, bytes]:
    turn1, turn2_raw = split_two_turn_replies(DRAWS_SUMMARIZE_AND_PLAN.read_bytes())
    turn2 = json.loads(turn2_raw)
    turn2["choices"][0]["message"]["content"] = json.dumps({"visual": None})
    return turn1, json.dumps(turn2).encode("utf-8")


def drawable_article_fetch(_url: str) -> FetchResult:
    """A captured page with four figures in a single unit."""
    page = read_text(FIXTURES_DIR / "pages" / "wind.html")
    return FetchResult(FetchOutcome.OK, status=200, body=page.encode("utf-8"))
