"""The articles one run works on, as every digest stage reads them.

The planner (TypeScript, `plan-feed-ingestion`) selects the day's articles and
writes `selected-articles.json`. `idhazh.read_selected_articles` builds this plan
from that file, and the stages read the plan it builds. Nothing writes it down:
the planner's file is the only thing handed from the planner to the workers, and
each job reads that file afresh.
"""

from __future__ import annotations

from typing import Self

from pydantic import Field, model_validator

from idhazh.contracts.article import UntrustedLine
from idhazh.contracts.base import (
    DateStamp,
    ItemId,
    Model,
    RunId,
    Slug,
    Timestamp,
    Url,
    UrlKey,
    derive_url_key,
)
from idhazh.contracts.item_health import TimeSource
from idhazh.contracts.taxonomy import SourceTier


class PlannedItem(Model):
    """One article the planner selected for the day.

    `item_id` is derived from `url_key`, so the same article carries the same
    id on every run of every day. `published_at` is the time the planner
    believes - the feed's own date, unless it claimed a future too far ahead to
    be true, in which case it is when the planner first saw the address.
    `time_source` says which of the two it is.

    `rank_score` is the planner's score for the article, the number the day is
    ordered on.
    """

    item_id: ItemId
    url_key: UrlKey
    canonical_url: Url = Field(description="After canonicalisation. url_key derives from it.")
    source_id: Slug = Field(description="The feed that carried it first.")
    tier: SourceTier
    title: UntrustedLine | None = None
    published_at: Timestamp | None = None
    time_source: TimeSource | None = Field(
        default=None,
        description="Which clock published_at came from. Null where no clock is claimed.",
    )
    rank_score: float = Field(ge=0.0, allow_inf_nan=False)

    @model_validator(mode="after")
    def _identity_is_rebuilt_not_trusted(self) -> Self:
        if self.url_key != derive_url_key(self.canonical_url):
            raise ValueError("url_key must be the sha256 of canonical_url, recomputed on read")
        if not self.item_id.startswith("article-"):
            raise ValueError("a selected article is addressed article-<id>")
        return self

    @model_validator(mode="after")
    def _the_clock_and_the_time_agree(self) -> Self:
        if self.time_source is not None and self.time_source.names_a_clock != (
            self.published_at is not None
        ):
            raise ValueError("time_source names a clock exactly when published_at carries a time")
        return self


class RunPlan(Model):
    """Which articles the planner assigned to this run's workers, best first."""

    date: DateStamp
    run_id: RunId
    generated_at: Timestamp = Field(description="When the planner evaluated the selection, UTC.")
    rank_version: Slug = Field(
        description="The planner's own name for the scoring this selection was made under."
    )
    shards: int = Field(
        ge=1,
        strict=True,
        description=(
            "Workers the planner dealt articles to: the highest worker assignment plus one. "
            "The run manifest records it, so it is read here and never recounted from the "
            "jobs that filed a row."
        ),
    )
    items: list[PlannedItem] = Field(default_factory=list)

    @model_validator(mode="after")
    def _the_list_is_distinct_and_the_run_is_its_own_day(self) -> Self:
        if self.run_id[:10] != self.date:
            raise ValueError("a run is named for its own UTC day")
        if len({item.url_key for item in self.items}) != len(self.items):
            raise ValueError("a planned list is deduplicated - url_key appears once")
        if len({item.item_id for item in self.items}) != len(self.items):
            raise ValueError("item ids must be distinct")
        return self
