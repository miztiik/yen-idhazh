"""What one assemble run's Top stories selection measured for one UTC digest revision."""

from __future__ import annotations

from datetime import date as calendar_date
from typing import ClassVar, Literal, Self

from pydantic import ConfigDict, Field, model_validator

from idhazh.contracts.base import (
    ChangelogEntry,
    CommitSha,
    Contract,
    DateStamp,
    RunId,
    Sha256,
    Slug,
)

TopStoriesSelectionMode = Literal["api", "fallback-legacy"]

_API_ONLY_COUNT_FIELDS: tuple[str, ...] = (
    "eligible_items",
    "candidate_count",
    "yesterday_overflow_count",
    "eligible_multi_outlet_clusters",
    "selected_multi_outlet_clusters",
    "omitted_band_low",
    "omitted_truncated",
    "omitted_clock_not_feed",
    "omitted_folded_into_cluster",
    "omitted_degenerate_text",
    "omitted_boilerplate_cluster",
    "omitted_no_reason",
    "omitted_desk_full",
    "omitted_source_cap",
    "omitted_cluster_cap",
    "omitted_subject_cap",
    "omitted_block_full",
    "capped_above_cutoff_count",
)

_API_ONLY_FLOAT_FIELDS: tuple[str, ...] = (
    "cutoff_score",
    "best_uncapped_omitted_score",
    "best_capped_score",
)


class SelectionRunRow(Contract):
    """One Top stories selection run record, keyed by `(date, run_id)`."""

    __schema_stem__: ClassVar[str] = "selection-run-row"
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-12-05",
            change="Record per-run Top stories funnel, recall, refusal and boundary metrics.",
            why="Measure selection outcomes across normal, zero-lead and fallback runs.",
        ),
    )
    model_config = ConfigDict(
        json_schema_extra={
            "readCompatibility": (
                "Initial shape; additive nullable fields default to null on older rows."
            )
        }
    )

    date: DateStamp = Field(description="UTC date of the digest, also the filed day.")
    run_id: RunId = Field(description="Execution identifier of the assemble run.")
    digest_revision: int = Field(ge=1, description="Ordinal of the last run in the digest.")
    digest_sha256: Sha256 = Field(
        description="SHA-256 hex digest of the assembled digest.json payload."
    )
    assembly_git_sha: CommitSha = Field(
        description="Full Git commit SHA of the assembly run."
    )
    selection_mode: TopStoriesSelectionMode = Field(
        description="Whether leads came from the local Top stories API or the legacy fallback."
    )
    algorithm: Slug = Field(description="Selection algorithm slug that ranked the leads.")
    algorithm_version: DateStamp = Field(
        description="UTC date stamp of the selection algorithm version."
    )
    selection_config_sha256: Sha256 = Field(
        description="SHA-256 hex digest of the committed lead and freshness knobs."
    )
    items_in: int = Field(ge=0, description="Total digest items evaluated for Top stories.")
    selected_count: int = Field(
        ge=0, description="Total Top stories selected in this assemble run."
    )
    real_reason_count: int = Field(
        ge=0, description="Selected leads justified by a non-fallback editorial signal."
    )
    from_yesterday_count: int = Field(
        ge=0, description="Selected leads published on the previous UTC day."
    )
    under_leading_min: bool = Field(
        description="True when selected leads fell below ui.leading_min and rendered empty."
    )
    eligible_items: int | None = Field(
        default=None,
        ge=0,
        description="Items passing eligibility gates, or null on legacy fallback.",
    )
    candidate_count: int | None = Field(
        default=None,
        ge=0,
        description="Eligible items earning a lead reason, or null on legacy fallback.",
    )
    yesterday_overflow_count: int | None = Field(
        default=None,
        ge=0,
        description="Selected yesterday leads past lead_max_yesterday, or null on legacy fallback.",
    )
    eligible_multi_outlet_clusters: int | None = Field(
        default=None,
        ge=0,
        description="Distinct eligible multi-outlet clusters at floor, or null on legacy fallback.",
    )
    selected_multi_outlet_clusters: int | None = Field(
        default=None,
        ge=0,
        description="Selected leads from eligible multi-outlet clusters, or null on fallback.",
    )
    omitted_band_low: int | None = Field(
        default=None,
        ge=0,
        description="Items omitted for low confidence band, or null on legacy fallback.",
    )
    omitted_truncated: int | None = Field(
        default=None,
        ge=0,
        description="Items omitted for truncated source text, or null on legacy fallback.",
    )
    omitted_clock_not_feed: int | None = Field(
        default=None,
        ge=0,
        description="Items omitted without a feed timestamp, or null on legacy fallback.",
    )
    omitted_folded_into_cluster: int | None = Field(
        default=None,
        ge=0,
        description="Items omitted because they folded into a cluster, or null on legacy fallback.",
    )
    omitted_degenerate_text: int | None = Field(
        default=None,
        ge=0,
        description="Items omitted for unreadable text, or null on legacy fallback.",
    )
    omitted_boilerplate_cluster: int | None = Field(
        default=None,
        ge=0,
        description="Items omitted by the boilerplate cluster guard, or null on legacy fallback.",
    )
    omitted_no_reason: int | None = Field(
        default=None,
        ge=0,
        description="Eligible items omitted for lacking a lead reason, or null on legacy fallback.",
    )
    omitted_desk_full: int | None = Field(
        default=None,
        ge=0,
        description="Candidates omitted by the per-desk lead cap, or null on legacy fallback.",
    )
    omitted_source_cap: int | None = Field(
        default=None,
        ge=0,
        description="Candidates omitted by the source lead cap, or null on legacy fallback.",
    )
    omitted_cluster_cap: int | None = Field(
        default=None,
        ge=0,
        description="Candidates omitted by the cluster lead cap, or null on legacy fallback.",
    )
    omitted_subject_cap: int | None = Field(
        default=None,
        ge=0,
        description="Candidates omitted by the subject lead cap, or null on legacy fallback.",
    )
    omitted_block_full: int | None = Field(
        default=None,
        ge=0,
        description="Candidates omitted after all lead slots filled, or null on legacy fallback.",
    )
    cutoff_score: float | None = Field(
        default=None,
        allow_inf_nan=False,
        description="Lowest selected lead score, or null when zero leads or on legacy fallback.",
    )
    best_uncapped_omitted_score: float | None = Field(
        default=None,
        allow_inf_nan=False,
        description="Highest score among block-full omitted candidates, or null when none.",
    )
    capped_above_cutoff_count: int | None = Field(
        default=None,
        ge=0,
        description="Diversity-capped candidates scoring above cutoff_score, or null on fallback.",
    )
    best_capped_score: float | None = Field(
        default=None,
        allow_inf_nan=False,
        description="Highest score among diversity-capped candidates above cutoff, or null.",
    )

    @model_validator(mode="after")
    def _counts_mode_and_boundaries_are_consistent(self) -> Self:
        calendar_date.fromisoformat(self.date)
        calendar_date.fromisoformat(self.algorithm_version)
        if self.real_reason_count > self.selected_count:
            raise ValueError("real_reason_count cannot exceed selected_count")
        if self.from_yesterday_count > self.selected_count:
            raise ValueError("from_yesterday_count cannot exceed selected_count")
        if self.selected_count > self.items_in:
            raise ValueError("selected_count cannot exceed items_in")
        if self.under_leading_min and self.selected_count != 0:
            raise ValueError("selected_count must be 0 when under_leading_min is true")

        if self.selection_mode == "fallback-legacy":
            present = [
                name
                for name in (*_API_ONLY_COUNT_FIELDS, *_API_ONLY_FLOAT_FIELDS)
                if getattr(self, name) is not None
            ]
            if present:
                raise ValueError(
                    f"fallback-legacy rows must leave API-only fields null: {', '.join(present)}"
                )
            return self

        missing = [name for name in _API_ONLY_COUNT_FIELDS if getattr(self, name) is None]
        if missing:
            raise ValueError(
                f"api rows must populate all API count fields: {', '.join(missing)}"
            )

        assert self.eligible_items is not None
        assert self.candidate_count is not None
        assert self.yesterday_overflow_count is not None
        assert self.eligible_multi_outlet_clusters is not None
        assert self.selected_multi_outlet_clusters is not None
        assert self.omitted_band_low is not None
        assert self.omitted_truncated is not None
        assert self.omitted_clock_not_feed is not None
        assert self.omitted_folded_into_cluster is not None
        assert self.omitted_degenerate_text is not None
        assert self.omitted_boilerplate_cluster is not None
        assert self.omitted_no_reason is not None
        assert self.omitted_desk_full is not None
        assert self.omitted_source_cap is not None
        assert self.omitted_cluster_cap is not None
        assert self.omitted_subject_cap is not None
        assert self.omitted_block_full is not None
        assert self.capped_above_cutoff_count is not None

        eligibility_omitted = (
            self.omitted_band_low
            + self.omitted_truncated
            + self.omitted_clock_not_feed
            + self.omitted_folded_into_cluster
            + self.omitted_degenerate_text
            + self.omitted_boilerplate_cluster
        )
        if self.items_in != self.eligible_items + eligibility_omitted:
            raise ValueError(
                "items_in must equal eligible_items plus all eligibility omission counts"
            )
        if self.eligible_items != self.candidate_count + self.omitted_no_reason:
            raise ValueError("eligible_items must equal candidate_count plus omitted_no_reason")
        if self.selected_multi_outlet_clusters > self.eligible_multi_outlet_clusters:
            raise ValueError(
                "selected_multi_outlet_clusters cannot exceed eligible_multi_outlet_clusters"
            )
        if self.selected_multi_outlet_clusters > self.selected_count:
            raise ValueError("selected_multi_outlet_clusters cannot exceed selected_count")
        if self.yesterday_overflow_count > self.from_yesterday_count:
            raise ValueError("yesterday_overflow_count cannot exceed from_yesterday_count")
        if self.under_leading_min and self.omitted_block_full != 0:
            raise ValueError("omitted_block_full must be 0 when under_leading_min is true")
        diversity_omitted = (
            self.omitted_desk_full
            + self.omitted_source_cap
            + self.omitted_cluster_cap
            + self.omitted_subject_cap
        )
        cap_omitted = diversity_omitted + self.omitted_block_full
        if not self.under_leading_min and self.candidate_count != self.selected_count + cap_omitted:
            raise ValueError(
                "candidate_count must equal selected_count plus all cap omission counts "
                "when under_leading_min is false"
            )
        if self.under_leading_min and cap_omitted > self.candidate_count:
            raise ValueError("cap omission counts cannot exceed candidate_count")
        if self.capped_above_cutoff_count > diversity_omitted:
            raise ValueError(
                "capped_above_cutoff_count cannot exceed diversity cap omission counts"
            )
        if self.selected_count == 0:
            if self.cutoff_score is not None:
                raise ValueError("cutoff_score must be null when selected_count is 0")
            if self.best_uncapped_omitted_score is not None:
                raise ValueError(
                    "best_uncapped_omitted_score must be null when selected_count is 0"
                )
            if self.capped_above_cutoff_count != 0:
                raise ValueError("capped_above_cutoff_count must be 0 when selected_count is 0")
            if self.best_capped_score is not None:
                raise ValueError("best_capped_score must be null when selected_count is 0")
        elif self.cutoff_score is None:
            raise ValueError("cutoff_score cannot be null when selected_count is positive")
        if self.omitted_block_full == 0 and self.best_uncapped_omitted_score is not None:
            raise ValueError(
                "best_uncapped_omitted_score must be null when omitted_block_full is 0"
            )
        if self.omitted_block_full > 0 and self.best_uncapped_omitted_score is None:
            raise ValueError(
                "best_uncapped_omitted_score cannot be null when omitted_block_full is positive"
            )
        if self.capped_above_cutoff_count == 0:
            if self.best_capped_score is not None:
                raise ValueError(
                    "best_capped_score must be null when capped_above_cutoff_count is 0"
                )
        elif (
            self.best_capped_score is None
            or self.cutoff_score is None
            or self.best_capped_score <= self.cutoff_score
        ):
            raise ValueError(
                "best_capped_score must exceed cutoff_score when capped_above_cutoff_count "
                "is positive"
            )
        return self
