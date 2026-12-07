"""Which digest accepted this active cluster state and this day's lifecycle evidence?"""

from __future__ import annotations

import re
from datetime import date
from typing import ClassVar, Final, Literal, Self

from pydantic import ConfigDict, Field, TypeAdapter, field_validator, model_validator

from idhazh.contracts.base import (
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

STORY_CLUSTERS_VERSION: Final = "2026-12-07"
_LIFECYCLE: Final[TypeAdapter[tuple[LifecycleChange, ...]]] = TypeAdapter(
    tuple[LifecycleChange, ...]
)


class StoryClustersRow(Contract):
    """One observation per UTC digest date, including its settled UUID evidence."""

    __schema_stem__: ClassVar[str] = "story-clusters-row"
    __require_explicit_version__: ClassVar[bool] = True
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version=STORY_CLUSTERS_VERSION,
            change="Declare digest-bound cluster counts and accepted UUID evidence.",
            why="Assembly must resume from accepted state, never a local proposal.",
        ),
    )
    model_config = ConfigDict(
        frozen=True,
        json_schema_extra={
            "readCompatibility": (
                "Initial shape; historical story-grouping is a separate read-only ledger."
            )
        },
    )

    version: Literal["2026-12-07"]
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
