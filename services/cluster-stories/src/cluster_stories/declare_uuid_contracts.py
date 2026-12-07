"""Which accepted evidence and candidate UUID changes may cross the reducer boundary?"""

from datetime import UTC, datetime
from typing import Annotated, Final, Literal, Self
from uuid import UUID

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator

SCHEMA_VERSION: Final = "2026-12-06"
# Protocol constant, not a recipe knob: changing it changes every newly minted
# identity for identical accepted evidence and breaks deterministic retry.
CLUSTER_UUID_NAMESPACE: Final = UUID("e5648834-5879-5ab4-93bb-10d94bb21d57")
UUID_CONTRACT_CHANGELOG: Final = (
    {"version": SCHEMA_VERSION, "change": "Declare accepted UUID evidence and candidates."},
)


def _utc(value: datetime) -> datetime:
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError("An aware UTC instant is required")
    return value.astimezone(UTC)


def _identity(value: str) -> str:
    if not value or value != value.strip():
        raise ValueError("Identities must be nonempty and have no surrounding whitespace")
    return value


UtcInstant = Annotated[datetime, AfterValidator(_utc)]
Identity = Annotated[str, AfterValidator(_identity)]


class Contract(BaseModel):
    model_config = ConfigDict(
        strict=True,
        frozen=True,
        extra="forbid",
        validate_default=True,
        revalidate_instances="always",
    )


class AcceptedKey(Contract):
    canonical_key: Identity
    first_accepted_at: UtcInstant


class ActiveCluster(Contract):
    cluster_id: UUID
    keys: tuple[AcceptedKey, ...] = Field(min_length=1)
    last_report_at: UtcInstant
    expires_at: UtcInstant

    @model_validator(mode="after")
    def valid_clock(self) -> Self:
        if len({key.canonical_key for key in self.keys}) != len(self.keys):
            raise ValueError("Cluster keys must be unique")
        # A surviving UUID retains its accepted clock when a split moves its
        # most recent key away. A key move is not a new report or clock rewind.
        if self.last_report_at < max(key.first_accepted_at for key in self.keys):
            raise ValueError("Last report cannot precede a member's first acceptance")
        if self.expires_at <= self.last_report_at:
            raise ValueError("Expiry must follow the last report")
        return self


class AcceptedActiveSlice(Contract):
    version: Literal["2026-12-06"] = SCHEMA_VERSION
    cutoff: UtcInstant
    clusters: tuple[ActiveCluster, ...]

    @model_validator(mode="after")
    def valid_active_slice(self) -> Self:
        ids = [cluster.cluster_id for cluster in self.clusters]
        keys = [key.canonical_key for cluster in self.clusters for key in cluster.keys]
        if len(set(ids)) != len(ids) or len(set(keys)) != len(keys):
            raise ValueError("Active UUIDs and canonical keys must be globally unique")
        if any(
            cluster.last_report_at > self.cutoff or cluster.expires_at <= self.cutoff
            for cluster in self.clusters
        ):
            raise ValueError("Accepted state must be live and not future-dated at its cutoff")
        return self


class CompleteGroup(Contract):
    canonical_keys: tuple[Identity, ...] = Field(min_length=1)

    @model_validator(mode="after")
    def unique_keys(self) -> Self:
        if len(set(self.canonical_keys)) != len(self.canonical_keys):
            raise ValueError("A complete group cannot repeat a canonical key")
        return self


class ResolveClusterIdsRequest(Contract):
    version: Literal["2026-12-06"] = SCHEMA_VERSION
    accepted_base: Identity
    source_delivery: Identity
    cutoff: UtcInstant
    admitted_fresh_keys: tuple[Identity, ...]
    accepted: AcceptedActiveSlice

    @model_validator(mode="after")
    def complete_admissions(self) -> Self:
        if self.cutoff < self.accepted.cutoff:
            raise ValueError("Cutoff cannot precede the accepted base cutoff")
        fresh = set(self.admitted_fresh_keys)
        known = {key.canonical_key for cluster in self.accepted.clusters for key in cluster.keys}
        if len(fresh) != len(self.admitted_fresh_keys):
            raise ValueError("Admissions must be unique")
        if fresh & known:
            raise ValueError("An accepted key cannot be admitted again")
        return self


class GroupIdentity(Contract):
    canonical_keys: tuple[Identity, ...] = Field(min_length=1)
    cluster_id: UUID | None

    @model_validator(mode="after")
    def canonical_order(self) -> Self:
        if tuple(sorted(set(self.canonical_keys))) != self.canonical_keys:
            raise ValueError("Candidate group keys must be sorted and unique")
        return self


class LifecycleChange(Contract):
    cluster_id: UUID
    state: Literal["active", "expired", "merged"]
    changed_at: UtcInstant
    last_report_at: UtcInstant
    expires_at: UtcInstant
    survivor_id: UUID | None = None

    @model_validator(mode="after")
    def valid_change(self) -> Self:
        if self.expires_at <= self.last_report_at or self.changed_at < self.last_report_at:
            raise ValueError("Lifecycle clocks are inconsistent")
        if self.state == "expired" and self.changed_at != self.expires_at:
            raise ValueError("Expiry is recorded at its deadline")
        if self.state != "expired" and self.changed_at >= self.expires_at:
            raise ValueError("Active and merged changes must precede expiry")
        if (self.state == "merged") != (self.survivor_id is not None):
            raise ValueError("Only merged changes require a survivor")
        if self.survivor_id == self.cluster_id:
            raise ValueError("A merge cannot survive as itself")
        return self


class CandidateClusterIds(Contract):
    version: Literal["2026-12-06"] = SCHEMA_VERSION
    accepted_base: Identity
    source_delivery: Identity
    cutoff: UtcInstant
    admitted_fresh_keys: tuple[Identity, ...]
    groups: tuple[GroupIdentity, ...]
    active: AcceptedActiveSlice
    lifecycle: tuple[LifecycleChange, ...]

    @model_validator(mode="after")
    def consistent_candidate(self) -> Self:
        if self.active.cutoff != self.cutoff:
            raise ValueError("Candidate and active cutoffs must agree")
        ids = {cluster.cluster_id for cluster in self.active.clusters}
        owners = {
            key.canonical_key: cluster.cluster_id
            for cluster in self.active.clusters
            for key in cluster.keys
        }
        grouped = [key for group in self.groups for key in group.canonical_keys]
        fresh = set(self.admitted_fresh_keys)
        if len(set(grouped)) != len(grouped) or len(fresh) != len(self.admitted_fresh_keys):
            raise ValueError("Candidate groups and admissions must be unique")
        if not fresh <= set(grouped) or not fresh <= owners.keys():
            raise ValueError("Candidate must assign every admission")
        if any(
            key.first_accepted_at != self.cutoff
            for cluster in self.active.clusters
            for key in cluster.keys
            if key.canonical_key in fresh
        ):
            raise ValueError("Fresh keys must be accepted at the candidate cutoff")
        for group in self.groups:
            if group.cluster_id is not None and group.cluster_id not in ids:
                raise ValueError("Group UUID must be active")
            if any(
                owners[key] != group.cluster_id for key in fresh.intersection(group.canonical_keys)
            ):
                raise ValueError("Admission ownership must agree with its group UUID")
        changed = [change.cluster_id for change in self.lifecycle]
        if len(set(changed)) != len(changed):
            raise ValueError("Each UUID has at most one candidate change")
        for change in self.lifecycle:
            if change.changed_at > self.cutoff:
                raise ValueError("Lifecycle cannot be future-dated")
            if (change.state == "active") != (change.cluster_id in ids):
                raise ValueError("Lifecycle state must agree with active UUIDs")
            if change.state == "active":
                cluster = next(
                    cluster
                    for cluster in self.active.clusters
                    if cluster.cluster_id == change.cluster_id
                )
                if (change.last_report_at, change.expires_at) != (
                    cluster.last_report_at,
                    cluster.expires_at,
                ):
                    raise ValueError("Active lifecycle clocks must agree with active evidence")
            if change.survivor_id is not None and change.survivor_id not in ids:
                raise ValueError("A merged survivor must be active")
        return self
