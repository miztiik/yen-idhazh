"""What does the planner's selected-articles file hand the digest jobs?

One named file in, the pipeline's own shapes out: the in-memory `RunPlan` every
stage reads, and the articles each worker takes. A job reads the file it was
given and checks only that it can use it. It does not compare the file with
another job's record of it: no checksum, commit, attempt or stored plan stands
between the planner's file and the worker that works on it.

The plan built here lives in memory only. Nothing writes it to a ledger.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from pydantic import ValidationError

from idhazh.contracts.item_health import TimeSource
from idhazh.contracts.run_plan import PlannedItem, RunPlan, SelectedInputBinding
from idhazh.contracts.selected_articles_file import (
    SelectedArticle,
    SelectedArticlesFile,
    TimingBasis,
)

#: What each planner timing basis means as the pipeline's own clock label.
TIME_SOURCE: Final[dict[TimingBasis, TimeSource]] = {
    TimingBasis.UNAVAILABLE: TimeSource.UNKNOWN,
    TimingBasis.PUBLISHED_AT: TimeSource.FEED,
    TimingBasis.FIRST_SEEN: TimeSource.FIRST_SEEN,
}


@dataclass(frozen=True)
class SelectedInput:
    """One selected-articles file, read."""

    articles: SelectedArticlesFile
    plan: RunPlan

    def shard(self, number: int) -> list[SelectedArticle]:
        """The articles the planner assigned to worker `number`, best first."""
        return [
            article for article in self.articles.articles if article.worker_assignment == number
        ]


def whole_seconds(instant: str) -> str:
    """`2026-12-11T05:06:07.123Z` as `2026-12-11T05:06:07Z`."""
    return f"{instant[:19]}Z"


def planned_item_of(article: SelectedArticle, *, rank_offset: float) -> PlannedItem:
    """One selected article as the plan row every stage reads."""
    return PlannedItem(
        item_id=article.item_id,
        url_key=article.url_key,
        canonical_url=article.canonical_url,
        source_id=article.feed_id,
        tier=article.tier,
        title=article.title,
        published_at=None if article.timing_at is None else whole_seconds(article.timing_at),
        time_source=TIME_SOURCE[article.timing_basis],
        rank_score=article.ratings.base_article_score + rank_offset,
    )


def _refused(what: str, error: ValidationError) -> ValueError:
    """Name where the file failed and why, never the value: it can be article text."""
    found = "; ".join(
        f"{'.'.join(str(step) for step in item['loc'])} ({item['type']})"
        for item in error.errors(include_input=False)[:5]
    )
    return ValueError(f"{what}: {found}")


def read_selected_input(path: Path) -> SelectedInput:
    """Read the planner's file and build the plan its articles make.

    Refuses a file Python cannot use: not the declared shape, or an article no
    worker was assigned to.
    """
    raw = path.read_bytes()
    try:
        selection = SelectedArticlesFile.model_validate_json(raw)
    except ValidationError as error:
        raise _refused("the selected-articles file is not its declared shape", error) from None
    workers = [article.worker_assignment for article in selection.articles]
    if any(worker is None for worker in workers):
        raise ValueError("the selected-articles file leaves an article without a worker")
    try:
        plan = RunPlan(
            version=RunPlan.schema_version(),
            date=selection.date,
            run_id=selection.run_id,
            generated_at=whole_seconds(selection.evaluated_at),
            selected_input=SelectedInputBinding(
                producer_sha=selection.producer_sha,
                attempt=selection.attempt,
                artifact_sha256=hashlib.sha256(raw).hexdigest(),
                config_sha256=selection.config_sha256,
                rank_version=f"selected-articles-{selection.schema_version}",
            ),
            items=[
                planned_item_of(article, rank_offset=selection.rank_offset)
                for article in selection.articles
            ],
            shards=max((worker for worker in workers if worker is not None), default=0) + 1,
        )
    except ValidationError as error:
        raise _refused("the selected articles do not make a plan", error) from None
    return SelectedInput(articles=selection, plan=plan)
