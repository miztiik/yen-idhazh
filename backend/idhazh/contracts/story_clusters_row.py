"""Which digest accepted this active cluster state, lifecycle evidence, and clustering rollups?"""

from __future__ import annotations

import re
from datetime import date
from typing import Annotated, ClassVar, Final, Literal, Self

from pydantic import ConfigDict, Field, TypeAdapter, field_validator, model_validator

from idhazh.contracts.base import (
    RECORDED_INSTANT_PATTERN,
    SHA256_PATTERN,
    ChangelogEntry,
    CommitSha,
    Contract,
    DateStamp,
    RunId,
    Sha256,
    canonical_json,
)
from idhazh.contracts.story_cluster_identity import AcceptedActiveSlice, LifecycleChange

PREVIOUS_STORY_CLUSTERS_VERSION: Final = "2026-12-07"
STORY_CLUSTERS_VERSION: Final = "2026-12-13"
STORY_CLUSTERS_READ_VERSIONS: Final = frozenset(
    {PREVIOUS_STORY_CLUSTERS_VERSION, STORY_CLUSTERS_VERSION}
)
_LIFECYCLE: Final[TypeAdapter[tuple[LifecycleChange, ...]]] = TypeAdapter(
    tuple[LifecycleChange, ...]
)
_MAX_SAFE_INTEGER: Final = (1 << 53) - 1
_COSINE_TOLERANCE: Final = 1e-9

_RecordedInstant = Annotated[str, Field(pattern=RECORDED_INSTANT_PATTERN)]
_Count = Annotated[int, Field(strict=True, ge=0, le=_MAX_SAFE_INTEGER)]
_Score = Annotated[float, Field(ge=-1.0, le=1.0, allow_inf_nan=False)]
_NonNegative = Annotated[float, Field(ge=0.0, allow_inf_nan=False)]
_Finite = Annotated[float, Field(allow_inf_nan=False)]

_ROLLUP_FIELDS: Final[tuple[str, ...]] = (
    "observed_at_utc",
    "multi_outlet_groups_today",
    "same_outlet_only_groups_today",
    "faithful_outlet_coverage_sum",
    "total_outlet_coverage_sum",
    "groups_with_earlier_outlets_36h",
    "items_linked_earlier_36h",
    "grouped_centroid_mean_cosine",
    "worst_group_centroid_min_cosine",
    "p10_group_centroid_min_cosine",
    "boilerplate_collapsed_groups",
    "grouped_median_summary_words",
    "silhouette_grouped",
    "silhouette_all",
    "davies_bouldin_index",
    "calinski_harabasz_index",
    "dbcv_index",
    "hubness_skewness_k10",
    "items_skipped_missing_time",
    "items_skipped_other",
    "merges_by_headline",
    "merges_by_singleton_cosine",
    "merges_by_centroid_guard",
    "merges_by_title_relax",
    "merges_vetoed_anchor",
    "merges_vetoed_same_outlet",
    "merges_vetoed_diameter",
    "merges_verified_same_event",
    "merges_rejected_different_event",
    "merges_deferred_stage2",
    "active_cluster_count",
    "lifecycle_merged_count",
    "lifecycle_expired_count",
    "encode_elapsed_ms",
    "cluster_elapsed_ms",
    "verify_elapsed_ms",
    "vector_cache_hits",
    "vector_cache_misses",
)

_REQUIRED_CURRENT_NONNULL_FIELDS: Final[tuple[str, ...]] = (
    "observed_at_utc",
    "multi_outlet_groups_today",
    "same_outlet_only_groups_today",
    "faithful_outlet_coverage_sum",
    "total_outlet_coverage_sum",
    "groups_with_earlier_outlets_36h",
    "items_linked_earlier_36h",
    "boilerplate_collapsed_groups",
    "items_skipped_missing_time",
    "items_skipped_other",
    "merges_by_headline",
    "merges_by_singleton_cosine",
    "merges_by_centroid_guard",
    "merges_by_title_relax",
    "merges_vetoed_anchor",
    "merges_vetoed_same_outlet",
    "merges_vetoed_diameter",
    "merges_verified_same_event",
    "merges_rejected_different_event",
    "merges_deferred_stage2",
    "active_cluster_count",
    "lifecycle_merged_count",
    "lifecycle_expired_count",
    "encode_elapsed_ms",
    "cluster_elapsed_ms",
    "verify_elapsed_ms",
    "vector_cache_hits",
    "vector_cache_misses",
)


class StoryClustersRow(Contract):
    """One observation per accepted digest revision, including UUID evidence and rollups."""

    __schema_stem__: ClassVar[str] = "story-clusters-row"
    __require_explicit_version__: ClassVar[bool] = True
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-12-13",
            change="Add nullable outlet, cohesion, topology, guardrail, and runtime rollups.",
            why="Console clustering tabs read run and day telemetry without nested structs.",
        ),
        ChangelogEntry(
            version="2026-12-07",
            change="Declare digest-bound cluster counts and accepted UUID evidence.",
            why="Assembly must resume from accepted state, never a local proposal.",
        ),
    )
    model_config = ConfigDict(
        frozen=True,
        json_schema_extra={
            "readCompatibility": (
                "Rows stamped 2026-12-07 read back with null rollup fields; "
                "historical story-grouping remains a separate read-only ledger."
            )
        },
    )

    version: Literal["2026-12-07", "2026-12-13"]
    date: DateStamp = Field(description="UTC date of the digest and the observation.")
    observation_revision: int = Field(ge=1, strict=True)
    digest_revision: int = Field(ge=1, strict=True)
    digest_sha256: Sha256
    assembly_git_sha: CommitSha
    accepted_base: CommitSha = Field(description="Commit whose accepted state was consulted.")
    source_delivery: RunId = Field(description="Stable source run behind the candidate.")
    recipe_sha256: Sha256
    items_published: int = Field(ge=0, strict=True)
    items_grouping_eligible: int = Field(
        ge=0, strict=True,
        description="Distinct digest articles whose full representation completed.",
    )
    items_folded: int = Field(ge=0, strict=True)
    groups_with_folds: int = Field(ge=0, strict=True)
    largest_group_size: int = Field(ge=0, strict=True)
    active: AcceptedActiveSlice
    lifecycle: tuple[LifecycleChange, ...]
    observed_at_utc: _RecordedInstant | None = Field(
        default=None, description="UTC instant when the cluster observation was recorded."
    )
    multi_outlet_groups_today: _Count | None = Field(default=None)
    same_outlet_only_groups_today: _Count | None = Field(default=None)
    faithful_outlet_coverage_sum: _Count | None = Field(default=None)
    total_outlet_coverage_sum: _Count | None = Field(default=None)
    groups_with_earlier_outlets_36h: _Count | None = Field(default=None)
    items_linked_earlier_36h: _Count | None = Field(default=None)
    grouped_centroid_mean_cosine: _Score | None = Field(default=None)
    worst_group_centroid_min_cosine: _Score | None = Field(default=None)
    p10_group_centroid_min_cosine: _Score | None = Field(default=None)
    boilerplate_collapsed_groups: _Count | None = Field(default=None)
    grouped_median_summary_words: _NonNegative | None = Field(default=None)
    silhouette_grouped: _Score | None = Field(default=None)
    silhouette_all: _Score | None = Field(default=None)
    davies_bouldin_index: _NonNegative | None = Field(default=None)
    calinski_harabasz_index: _NonNegative | None = Field(default=None)
    dbcv_index: _Score | None = Field(default=None)
    hubness_skewness_k10: _Finite | None = Field(default=None)
    items_skipped_missing_time: _Count | None = Field(default=None)
    items_skipped_other: _Count | None = Field(default=None)
    merges_by_headline: _Count | None = Field(default=None)
    merges_by_singleton_cosine: _Count | None = Field(default=None)
    merges_by_centroid_guard: _Count | None = Field(default=None)
    merges_by_title_relax: _Count | None = Field(default=None)
    merges_vetoed_anchor: _Count | None = Field(default=None)
    merges_vetoed_same_outlet: _Count | None = Field(default=None)
    merges_vetoed_diameter: _Count | None = Field(default=None)
    merges_verified_same_event: _Count | None = Field(default=None)
    merges_rejected_different_event: _Count | None = Field(default=None)
    merges_deferred_stage2: _Count | None = Field(default=None)
    active_cluster_count: _Count | None = Field(default=None)
    lifecycle_merged_count: _Count | None = Field(default=None)
    lifecycle_expired_count: _Count | None = Field(default=None)
    encode_elapsed_ms: _NonNegative | None = Field(default=None)
    cluster_elapsed_ms: _NonNegative | None = Field(default=None)
    verify_elapsed_ms: _NonNegative | None = Field(default=None)
    vector_cache_hits: _Count | None = Field(default=None)
    vector_cache_misses: _Count | None = Field(default=None)

    @field_validator("active", mode="before")
    @classmethod
    def _read_active_storage_cells(cls, value: object) -> object:
        # Parquet yields JSON-shaped Python cells; the nested wire models are strict.
        if isinstance(value, dict):
            if "version" not in value:
                raise ValueError("accepted active evidence must declare its version")
            return AcceptedActiveSlice.model_validate_json(canonical_json(value))
        return value

    @field_validator("lifecycle", mode="before")
    @classmethod
    def _read_lifecycle_storage_cells(cls, value: object) -> object:
        if isinstance(value, list):
            return _LIFECYCLE.validate_json(canonical_json(value))
        return value

    @model_validator(mode="after")
    def _counts_fit_the_digest(self) -> Self:
        folded, groups, largest = self.items_folded, self.groups_with_folds, self.largest_group_size
        if not folded + groups <= self.items_grouping_eligible <= self.items_published:
            raise ValueError("folded and kept articles must fit the completed and published totals")
        if not folded:
            if groups or largest:
                raise ValueError("no folds means no group or largest group")
        elif not 1 <= groups <= folded or not (
            1 + (folded + groups - 1) // groups <= largest <= folded - groups + 2
        ):
            raise ValueError("the number and size of groups must fit the folded articles")
        return self

    @model_validator(mode="after")
    def _lifecycle_fits_the_active_slice(self) -> Self:
        if self.active.cutoff.date() != date.fromisoformat(self.date):
            raise ValueError("the trusted cutoff must fall on the observation's UTC date")
        active = {cluster.cluster_id: cluster for cluster in self.active.clusters}
        if any(
            re.fullmatch(SHA256_PATTERN, key.canonical_key) is None
            for cluster in active.values()
            for key in cluster.keys
        ):
            raise ValueError("active canonical keys must be derived SHA-256 identities")

        changes = {change.cluster_id: change for change in self.lifecycle}
        if len(changes) != len(self.lifecycle):
            raise ValueError("each UUID has at most one settled lifecycle entry per date")
        for change in self.lifecycle:
            if change.changed_at > self.active.cutoff:
                raise ValueError("lifecycle cannot be future-dated")
            cluster = active.get(change.cluster_id)
            if (change.state == "active") != (cluster is not None):
                raise ValueError("lifecycle state must agree with active UUIDs")
            if cluster is not None and (change.last_report_at, change.expires_at) != (
                cluster.last_report_at, cluster.expires_at
            ):
                raise ValueError("lifecycle clocks must agree with active evidence")
            if change.survivor_id is not None and change.survivor_id not in active:
                survivor = changes.get(change.survivor_id)
                if survivor is None or survivor.changed_at < change.changed_at:
                    raise ValueError("a merged survivor must be live or retired later in this row")
        return self

    @model_validator(mode="after")
    def _rollups_fit_version_and_counts(self) -> Self:
        if self.version == PREVIOUS_STORY_CLUSTERS_VERSION:
            if any(getattr(self, field) is not None for field in _ROLLUP_FIELDS):
                raise ValueError(
                    "historical 2026-12-07 story-clusters rows cannot carry rollup columns"
                )
            return self

        for field in _REQUIRED_CURRENT_NONNULL_FIELDS:
            if getattr(self, field) is None:
                raise ValueError(f"current story-clusters rows require {field}")

        assert self.items_skipped_missing_time is not None
        assert self.items_skipped_other is not None
        if (
            self.items_grouping_eligible
            + self.items_skipped_missing_time
            + self.items_skipped_other
            != self.items_published
        ):
            raise ValueError("completed and skipped digest articles must sum to items_published")

        assert self.multi_outlet_groups_today is not None
        assert self.same_outlet_only_groups_today is not None
        assert self.boilerplate_collapsed_groups is not None
        assert self.faithful_outlet_coverage_sum is not None
        assert self.total_outlet_coverage_sum is not None
        groups = self.groups_with_folds
        if self.multi_outlet_groups_today + self.same_outlet_only_groups_today != groups:
            raise ValueError(
                "multi-outlet and same-outlet group counts must sum to groups_with_folds"
            )
        if self.boilerplate_collapsed_groups > groups:
            raise ValueError("boilerplate_collapsed_groups cannot exceed groups_with_folds")
        grouped_items = self.items_folded + groups
        if (
            self.faithful_outlet_coverage_sum > self.total_outlet_coverage_sum
            or self.total_outlet_coverage_sum > grouped_items
        ):
            raise ValueError("outlet coverage sums must nest within grouped digest articles")
        if groups == 0 and self.total_outlet_coverage_sum != 0:
            raise ValueError("no folded groups means zero outlet coverage sum")
        if groups >= 1 and self.total_outlet_coverage_sum < groups + self.multi_outlet_groups_today:
            raise ValueError(
                "multi-outlet groups require at least two outlets per multi-outlet group"
            )

        assert self.groups_with_earlier_outlets_36h is not None
        assert self.items_linked_earlier_36h is not None
        distinct_groups_today = self.items_grouping_eligible - self.items_folded
        if (
            self.groups_with_earlier_outlets_36h > distinct_groups_today
            or self.items_linked_earlier_36h > self.items_grouping_eligible
        ):
            raise ValueError(
                "earlier 36h coverage counts must fit today's assessed groups and articles"
            )
        if (
            (self.groups_with_earlier_outlets_36h == 0)
            != (self.items_linked_earlier_36h == 0)
            or self.groups_with_earlier_outlets_36h > self.items_linked_earlier_36h
        ):
            raise ValueError("earlier 36h group and article counts must agree")

        has_groups = groups >= 1
        group_metrics = (
            self.grouped_centroid_mean_cosine,
            self.worst_group_centroid_min_cosine,
            self.p10_group_centroid_min_cosine,
            self.grouped_median_summary_words,
        )
        if any((metric is not None) != has_groups for metric in group_metrics):
            raise ValueError(
                "group cohesion and summary-word rollups are present iff groups_with_folds >= 1"
            )
        if has_groups:
            assert self.grouped_centroid_mean_cosine is not None
            assert self.worst_group_centroid_min_cosine is not None
            assert self.p10_group_centroid_min_cosine is not None
            if (
                self.worst_group_centroid_min_cosine
                > self.p10_group_centroid_min_cosine + _COSINE_TOLERANCE
                or self.worst_group_centroid_min_cosine
                > self.grouped_centroid_mean_cosine + _COSINE_TOLERANCE
            ):
                raise ValueError(
                    "worst_group_centroid_min_cosine cannot exceed p10 or mean group cosine"
                )

        merged_count = sum(1 for change in self.lifecycle if change.state == "merged")
        expired_count = sum(1 for change in self.lifecycle if change.state == "expired")
        if (
            self.active_cluster_count != len(self.active.clusters)
            or self.lifecycle_merged_count != merged_count
            or self.lifecycle_expired_count != expired_count
        ):
            raise ValueError(
                "cluster lifecycle rollup counts must match active and lifecycle evidence"
            )
        return self
