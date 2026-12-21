"""Clean article storage and private preparation evidence, without source metadata."""

from __future__ import annotations

from datetime import date, datetime
from typing import Annotated, Any, ClassVar, Literal, Self

from pydantic import Field, StringConstraints, field_validator, model_validator

from idhazh.contracts.base import ChangelogEntry, Contract, Model, Sha256

CORPUS_VERSION = "2026-12-06"
Count = Annotated[int, Field(strict=True, ge=0, le=2**53 - 1)]
PositiveCount = Annotated[int, Field(strict=True, ge=1, le=2**53 - 1)]
Percent = Annotated[int, Field(strict=True, ge=0, le=100)]
UtcDay = Annotated[str, StringConstraints(pattern=r"^\d{4}-\d{2}-\d{2}$")]
UtcMonth = Annotated[str, StringConstraints(pattern=r"^\d{4}-\d{2}$")]
UtcInstant = Annotated[
    str, StringConstraints(pattern=r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$")
]
GitSha = Annotated[str, StringConstraints(pattern=r"^(?:[0-9a-f]{40}|[0-9a-f]{64})$")]
CorpusFaultReason = Literal[
    "missing_input", "invalid_input", "input_limit", "invalid_snapshot", "snapshot_limit",
    "timeout", "interrupted", "write_failed", "internal",
]
CorpusStatus = Literal[
    "prepared", "unchanged", "no_eligible_articles", "no_older_articles",
    "monthly_limit_reached", "no_input", "corpus_changed", "failed",
]


def _instant(value: str | None) -> str | None:
    if value is not None:
        datetime.fromisoformat(value.replace("Z", "+00:00"))
    return value


def _month(value: str | None) -> str | None:
    if value is not None:
        date.fromisoformat(f"{value}-01")
    return value


class ArticleCorpusContract(Contract):
    """Require the initial explicit stamp; no legacy corpus format is consumed."""

    __schema_stem__ = "article-corpus"
    __require_explicit_version__ = True
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version=CORPUS_VERSION,
            change="Declare clean article snapshots and private preparation evidence.",
            why="The harvester and publisher share verified source-free storage contracts.",
        ),
    )
    version: Literal["2026-12-06"]

    @classmethod
    def json_schema(cls) -> dict[str, Any]:
        schema = super().json_schema()
        schema["readCompatibility"] = (
            "initial_format; preserve historical files; "
            "incompatible changes require a read-side migration"
        )
        return schema


class ArticleCorpusRow(ArticleCorpusContract):
    __schema_stem__ = "article-corpus-row"

    url_key: Sha256
    captured_at: UtcInstant
    text: str
    truncated: bool = Field(strict=True)

    _valid_capture = field_validator("captured_at")(_instant)

    @field_validator("text")
    @classmethod
    def nonblank_text(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("corpus text must not be blank")
        return value


class ArticleCorpusPart(Model):
    sha256: Sha256
    rows: PositiveCount
    bytes: PositiveCount


class ArticleCorpusSnapshot(ArticleCorpusContract):
    __schema_stem__ = "article-corpus-snapshot"

    rows: Count
    parts: list[ArticleCorpusPart]
    rotation_month: UtcMonth | None
    month_capacity_rows: PositiveCount | None
    month_refresh_percent: Percent | None
    opening_rows_remaining: Count
    evicted_keys_this_month: list[Sha256]

    _valid_month = field_validator("rotation_month")(_month)

    @model_validator(mode="after")
    def complete_checkpoint(self) -> Self:
        if sum(part.rows for part in self.parts) != self.rows:
            raise ValueError("part row counts must equal snapshot rows")
        if len({part.sha256 for part in self.parts}) != len(self.parts):
            raise ValueError("part digests must be distinct")
        if len(set(self.evicted_keys_this_month)) != len(self.evicted_keys_this_month):
            raise ValueError("evicted keys must be distinct")
        policy = (self.rotation_month, self.month_capacity_rows, self.month_refresh_percent)
        if any(value is None for value in policy) and any(value is not None for value in policy):
            raise ValueError("month policy must be entirely known or absent")
        if self.opening_rows_remaining > self.rows:
            raise ValueError("opening residents cannot exceed retained rows")
        if self.rotation_month is None and (
            self.rows or self.opening_rows_remaining or self.evicted_keys_this_month
        ):
            raise ValueError("an uncheckpointed snapshot must be empty")
        if self.rows == 0 and self.rotation_month is not None:
            raise ValueError("an empty snapshot must have no month policy")
        if self.month_capacity_rows is not None and self.month_refresh_percent is not None:
            evicted = len(self.evicted_keys_this_month)
            target = self.month_capacity_rows * self.month_refresh_percent // 100
            if evicted > target:
                raise ValueError("evicted keys cannot exceed the frozen monthly allowance")
            if self.opening_rows_remaining + evicted > self.month_capacity_rows:
                raise ValueError("opening residents and evictions cannot exceed opening capacity")
        return self


class CorpusObservation(ArticleCorpusContract):
    __schema_stem__ = "corpus-observation"

    run_id: str = Field(min_length=1)
    attempt: PositiveCount
    git_sha: GitSha
    digest_date: UtcDay
    trigger: Literal["scheduled", "manual"]
    observed_at_utc: UtcInstant
    status: CorpusStatus
    input_coverage: Literal["read", "partial", "unknown", "not_read"]
    fault_reason: CorpusFaultReason | None = None
    rows_before: Count | None = None
    rows_after: Count | None = None
    new_rows: Count | None = None
    evicted_rows: Count | None = None
    newest_captured_at: UtcInstant | None = None
    stored_bytes: Count | None = None
    rotation_month: UtcMonth | None = None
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

    @field_validator("digest_date")
    @classmethod
    def valid_day(cls, value: str) -> str:
        date.fromisoformat(value)
        return value

    @model_validator(mode="after")
    def verified_arithmetic(self) -> Self:
        counts = (self.rows_before, self.rows_after, self.new_rows, self.evicted_rows)
        if all(value is not None for value in counts):
            before, after, new, evicted = counts
            assert before is not None and after is not None
            assert new is not None and evicted is not None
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


class ArticleCorpusUpdate(Model):
    prepared_month: UtcMonth
    manifest_sha256: Sha256
    write_part_sha256s: list[Sha256]
    delete_part_sha256s: list[Sha256]

    _valid_month = field_validator("prepared_month")(_month)

    @model_validator(mode="after")
    def distinct_changes(self) -> Self:
        writes, deletes = self.write_part_sha256s, self.delete_part_sha256s
        if len(set(writes)) != len(writes) or len(set(deletes)) != len(deletes):
            raise ValueError("part changes must be distinct")
        if set(writes) & set(deletes):
            raise ValueError("a part cannot be both written and deleted")
        return self


class ArticleCorpusSeal(ArticleCorpusContract):
    __schema_stem__ = "article-corpus-seal"

    observation: CorpusObservation
    baseline_manifest_sha256: Sha256 | None
    update: ArticleCorpusUpdate | None

    @model_validator(mode="after")
    def preparation_is_not_publication(self) -> Self:
        if (self.update is not None) != (self.observation.status == "prepared"):
            raise ValueError("only a prepared observation carries an update")
        if self.update is not None and self.baseline_manifest_sha256 is None:
            raise ValueError("an update requires a verified baseline")
        return self
