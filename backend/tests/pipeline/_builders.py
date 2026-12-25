"""Which recorded inputs do the Python contract and evaluation tests share?"""

from __future__ import annotations

from typing import Final

from support.paths import CONTRACT_FIXTURES_DIR, read_text

from idhazh.contracts.article import Article
from idhazh.contracts.base import derive_url_key
from idhazh.contracts.eval_row import EvalRow
from idhazh.contracts.item_health import TimeSource
from idhazh.contracts.knobs.evaluation import EvaluationConfig
from idhazh.contracts.run_plan import PlannedItem, RunPlan
from idhazh.contracts.summary import Summary
from idhazh.evals.score import to_eval_row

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
