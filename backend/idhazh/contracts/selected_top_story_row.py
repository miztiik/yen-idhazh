"""What the Top stories selector chose for one assembled UTC digest revision."""

from __future__ import annotations

from datetime import date as calendar_date
from typing import ClassVar, Literal, Self

from pydantic import ConfigDict, Field, model_validator

from idhazh.contracts.base import (
    ChangelogEntry,
    CommitSha,
    Contract,
    DateStamp,
    ItemId,
    RunId,
    Sha256,
    Slug,
)

TopStoryReasonKind = Literal[
    "multi-outlet-cluster",
    "shared-subject",
    "watchlist",
    "carried-by",
    "desk-fallback",
]


class SelectedTopStoryRow(Contract):
    """One selected front-page Top story row, keyed by `(date, run_id, position)`."""

    __schema_stem__: ClassVar[str] = "selected-top-story-row"
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-12-08",
            change="Allow a null legacy desk on selected lead rows.",
            why="Current lead rows keep their attribution without storing another content label.",
        ),
        ChangelogEntry(
            version="2026-12-05",
            change="Record per-lead Top stories scores, attribution and digest provenance.",
            why="Track front-page selection evolution, attribution and scoring inputs across runs.",
        ),
    )
    model_config = ConfigDict(
        json_schema_extra={
            "readCompatibility": (
                "Recorded historical desks remain readable; current rows may leave desk null."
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
    algorithm: Slug = Field(description="Selection algorithm slug that ranked the leads.")
    algorithm_version: DateStamp = Field(
        description="UTC date stamp of the selection algorithm version."
    )
    selection_config_sha256: Sha256 = Field(
        description="SHA-256 hex digest of the committed lead and freshness knobs."
    )
    position: int = Field(ge=1, description="1-based slot in the selected Top stories list.")
    leads_selected: int = Field(
        ge=1, description="Total Top stories selected in this assemble run."
    )
    item_id: ItemId = Field(description="Identifier of the selected lead article.")
    desk: Slug | None = Field(default=None, description="Recorded desk for legacy leads only.")
    source_id: Slug = Field(description="Source identifier of the selected lead.")
    cluster_anchor_item_id: ItemId = Field(
        description="Anchor article identifier of the lead's same-story cluster."
    )
    score: float = Field(allow_inf_nan=False, description="Final Top stories ranking score.")
    rank_score: float | None = Field(
        default=None,
        allow_inf_nan=False,
        description="Plan-time article rank score, or null if absent.",
    )
    shared_subject_term: float = Field(
        ge=0.0,
        allow_inf_nan=False,
        description="Non-negative shared-subject term added before freshness decay.",
    )
    multi_outlet_term: float = Field(
        ge=0.0,
        allow_inf_nan=False,
        description="Non-negative multi-outlet cluster prominence term.",
    )
    also_covered_by: int | None = Field(
        default=None,
        ge=0,
        description="Same-day peer outlet coverage count, or null if absent.",
    )
    faithful_outlets_today: int = Field(
        ge=1,
        description="Distinct faithful outlets covering this story cluster today.",
    )
    freshness: float = Field(
        ge=0.0,
        allow_inf_nan=False,
        description="Non-negative freshness decay multiplier at selection time.",
    )
    reason_kind: TopStoryReasonKind = Field(
        description="Closed classification of why this story earned a lead slot."
    )
    from_yesterday: bool = Field(
        description="True when the selected lead was carried from the previous UTC day."
    )
    from_desk_fallback: bool = Field(
        description="True when the lead filled a slot via desk fallback."
    )
    rank_term: float | None = Field(
        default=None,
        allow_inf_nan=False,
        description="Weighted plan-time rank term before freshness decay, or null on earlier rows.",
    )
    age_hours: float | None = Field(
        default=None,
        ge=0.0,
        allow_inf_nan=False,
        description="UTC hours from article published_at to selection clock, or null if unknown.",
    )
    primary_subject_id: Slug | None = Field(
        default=None,
        description="Strongest matched watchlist entity slug on the lead title, or null if none.",
    )

    @model_validator(mode="after")
    def _dates_and_position_are_valid(self) -> Self:
        calendar_date.fromisoformat(self.date)
        calendar_date.fromisoformat(self.algorithm_version)
        if not 1 <= self.position <= self.leads_selected:
            raise ValueError("position must fall between 1 and leads_selected")
        return self
