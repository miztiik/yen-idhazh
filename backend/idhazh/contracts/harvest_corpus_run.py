"""What verified corpus outcome did one published harvest attempt record?"""

from __future__ import annotations

from datetime import date
from typing import ClassVar, Literal, Self

from pydantic import Field, field_validator, model_validator

from idhazh.contracts.article_corpus import (
    CorpusFaultReason,
    Count,
    Percent,
    PositiveCount,
    UtcDay,
    UtcInstant,
    UtcMonth,
    _instant,
    _month,
)
from idhazh.contracts.base import ChangelogEntry, Contract, RunId


class HarvestCorpusRun(Contract):
    """Public scalar evidence; prepared updates and unknown readings are not successes."""

    __schema_stem__ = "harvest-corpus-run"
    __require_explicit_version__ = True
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-12-06",
            change="Declare verified harvest outcomes with attempt-preserving identity.",
            why="Preparing an update does not prove that publication changed the corpus.",
        ),
    )

    version: Literal["2026-12-06"]
    run_id: RunId
    attempt: PositiveCount
    date: UtcDay = Field(description="Original observed_at_utc day, fixed on push retries.")
    digest_date: UtcDay = Field(description="Source digest's UTC day, not the filing day.")
    observed_at_utc: UtcInstant
    trigger: Literal["scheduled", "manual"]
    status: Literal[
        "applied", "unchanged", "no_eligible_articles", "no_older_articles",
        "monthly_limit_reached", "no_input", "corpus_changed", "failed",
    ]
    input_coverage: Literal["read", "partial", "unknown", "not_read"]
    fault_reason: CorpusFaultReason | None = None
    rows_before: Count | None = None
    rows_after: Count | None = None
    new_rows: Count | None = None
    evicted_rows: Count | None = None
    newest_captured_at: UtcInstant | None = None
    stored_bytes: Count | None = None
    rotation_month: UtcMonth | None = Field(
        default=None, description="Verified snapshot's UTC month, not the current clock month.",
    )
    capacity_rows: PositiveCount | None = None
    monthly_refresh_percent: Percent | None = None
    month_target_rows: Count | None = None
    month_replaced_after: Count | None = None
    observed_items: Count | None = None
    eligible_articles: Count | None = None
    invalid_items: Count | None = None
    fetch_failed_items: Count | None = None
    extract_failed_items: Count | None = None
    quality_rejected_items: Count | None = None
    truncated_candidates: Count | None = None

    _valid_observation = field_validator("observed_at_utc", "newest_captured_at")(_instant)
    _valid_month = field_validator("rotation_month")(_month)

    @field_validator("date", "digest_date")
    @classmethod
    def valid_day(cls, value: str) -> str:
        date.fromisoformat(value)
        return value

    @model_validator(mode="after")
    def verified_outcome(self) -> Self:
        if self.date != self.observed_at_utc[:10]:
            raise ValueError("receipt date must be the original UTC observation day")
        before, after, new, evicted = (
            self.rows_before, self.rows_after, self.new_rows, self.evicted_rows,
        )
        if self.status == "applied" and (
            before is None or after is None or new is None or evicted is None or new == 0
        ):
            raise ValueError("applied requires verified counts and newly admitted articles")
        if before is not None and after is not None and new is not None and evicted is not None:
            if after != before + new - evicted:
                raise ValueError("verified row counts must balance")
        if (
            self.month_replaced_after is not None and self.month_target_rows is not None
            and self.month_replaced_after > self.month_target_rows
        ):
            raise ValueError("monthly replacements cannot exceed the verified target")
        if (
            self.truncated_candidates is not None and self.eligible_articles is not None
            and self.truncated_candidates > self.eligible_articles
        ):
            raise ValueError("truncated candidates must be eligible")
        return self
