"""How does Assembly file the UUID evidence accepted with one exact digest?"""

from __future__ import annotations

from collections import Counter
from datetime import date
from typing import TYPE_CHECKING, Final

from idhazh import completed_writes, config, day_partition, ledger, month_partition
from idhazh.contracts.base import derive_text_digest
from idhazh.contracts.digest_day import DigestDay
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.knobs.gardener import CompactionPolicy
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.ledgers import LedgersConfig
from idhazh.contracts.story_cluster_identity import CandidateClusterIds, LifecycleChange
from idhazh.contracts.story_clusters_row import STORY_CLUSTERS_VERSION, StoryClustersRow
from idhazh.ledger import paths
from idhazh.ledger.persist import rows_for_model

if TYPE_CHECKING:
    from collections.abc import Collection
    from pathlib import Path

_LEDGER: Final = LedgerName.STORY_CLUSTERS


def accepted_days(through: date, *, config_dir: Path) -> tuple[str, ...]:
    """Name the retained UTC dates, oldest first, without reading the archive."""
    registry = LedgersConfig.from_json(
        (config_dir / paths.REGISTRY_FILENAME).read_text(encoding="utf-8")
    )
    onboarded = next(
        family.onboarded for family in registry.families if family.name == _LEDGER.value
    )
    task = config.compaction_task(_LEDGER, registry=ledger.registry_entries(registry))
    declaration = config_dir / config.GARDENER_TASKS_DIR / f"{task}{config.DECLARATION_SUFFIX}"
    policy = CompactionPolicy.model_validate_json(declaration.read_text(encoding="utf-8"))
    if policy.ledger is not _LEDGER or not policy.yearly_prune_enable or (
        policy.yearly_keep_months is None
    ):
        raise ValueError(f"{_LEDGER.value}: accepted evidence requires finite yearly retention")
    # A year expires at January 1 after its end plus the configured calendar months.
    oldest_month = month_partition.oldest_month_kept(through, policy.yearly_keep_months + 1)
    first = max(onboarded, date(max(1, int(oldest_month.rsplit("-", 1)[0])), 1, 1))
    return tuple(reversed(
        day_partition.days_in_window(through.isoformat(), (through - first).days)
    ))


def read_accepted(state: Path, through: date, *, config_dir: Path) -> StoryClustersRow | None:
    """Read only an accepted tree; a partial or lost date never means there is no history."""
    rows = ledger.load_days(
        state, _LEDGER, accepted_days(through, config_dir=config_dir), model=StoryClustersRow
    )
    return rows[-1] if rows else None


def _settle_lifecycle(
    candidate: CandidateClusterIds, previous: StoryClustersRow | None, *, day: str, limit: int,
) -> tuple[LifecycleChange, ...]:
    prior = {
        cluster.cluster_id: cluster for cluster in (previous.active.clusters if previous else ())
    }
    active = {cluster.cluster_id for cluster in candidate.active.clusters}
    changes = {change.cluster_id: change for change in candidate.lifecycle}
    if not active - prior.keys() <= changes.keys():
        raise ValueError("new active UUIDs must have lifecycle evidence")
    for cluster_id, cluster in prior.items():
        expired = cluster.expires_at <= candidate.cutoff
        if cluster_id in active:
            if expired:
                raise ValueError("an expired UUID cannot return to the active slice")
            continue
        change = changes.get(cluster_id)
        if change is None or change.state != ("expired" if expired else "merged") or (
            change.last_report_at, change.expires_at
        ) != (cluster.last_report_at, cluster.expires_at):
            raise ValueError("retired UUIDs must retain their last accepted report and expiry")

    history = (
        {change.cluster_id: change for change in previous.lifecycle}
        if previous and previous.date == day else {}
    )
    if any(
        change.state != "active" and cluster_id in active
        for cluster_id, change in history.items()
    ):
        raise ValueError("a terminal UUID cannot return to the active slice")
    for change in candidate.lifecycle:
        held = history.get(change.cluster_id)
        if held is not None and held.state != "active":
            if held != change:
                raise ValueError("a terminal lifecycle entry cannot change")
            continue
        if change.state != "active" and change.cluster_id not in prior:
            raise ValueError("only an accepted active UUID may be retired")
        history[change.cluster_id] = change
    if len(history) > limit:
        raise ValueError(f"{_LEDGER.value} {day}: settled lifecycle exceeds the per-day limit")
    return tuple(history[cluster_id] for cluster_id in sorted(history))


def record(
    state: Path,
    day: DigestDay,
    digest_json: str,
    *,
    candidate: CandidateClusterIds,
    previous: StoryClustersRow | None,
    recipe_sha256: str,
    identity: WriterIdentity,
    max_lifecycle_entries: int,
    completed_item_ids: Collection[str],
    reuse_draft: bool = False,
) -> Path | None:
    """Write a candidate from explicit accepted evidence; local drafts never supply a base."""
    if max_lifecycle_entries < 1:
        raise ValueError("cluster lifecycle limit must be positive")
    candidate = CandidateClusterIds.model_validate(candidate)
    if (
        candidate.cutoff.date().isoformat() != day.date
        or not any(run.run_id == candidate.source_delivery for run in day.runs)
        or DigestDay.from_json(digest_json) != day
    ):
        raise ValueError("cluster candidate does not describe the exact digest and source delivery")
    if previous is not None and (
        previous.date > day.date or candidate.cutoff < previous.active.cutoff
    ):
        raise ValueError("cluster candidate cannot precede its accepted base")
    same_day = previous if previous is not None and previous.date == day.date else None
    digest_sha256 = derive_text_digest(digest_json)
    digest_revision = day.runs[-1].n
    if same_day is not None:
        if digest_revision < same_day.digest_revision:
            raise ValueError("cluster observation cannot roll back its digest revision")
        delivered = same_day.source_delivery == candidate.source_delivery
        unchanged = same_day.digest_sha256 == digest_sha256
        if (delivered or unchanged) and candidate.admitted_fresh_keys:
            raise ValueError("an already accepted delivery cannot admit fresh reports")
        if unchanged:
            return None

    completed = set(completed_item_ids)
    items = {item.item_id: item for item in day.items}
    if not completed <= items.keys():
        raise ValueError("completed articles must come from the digest")
    folds = Counter(item.same_story_as for item in day.items if item.same_story_as is not None)
    if any(
        item.same_story_as is not None
        and (item.item_id not in completed or item.same_story_as not in completed)
        for item in day.items
    ):
        raise ValueError("folds must only link articles whose full representation completed")
    row = StoryClustersRow(
        version=STORY_CLUSTERS_VERSION,
        date=day.date,
        observation_revision=1 if same_day is None else same_day.observation_revision + 1,
        digest_revision=digest_revision,
        digest_sha256=digest_sha256,
        assembly_git_sha=identity.git_sha,
        accepted_base=candidate.accepted_base,
        source_delivery=candidate.source_delivery,
        recipe_sha256=recipe_sha256,
        items_published=len(day.items),
        items_grouping_eligible=len(completed),
        items_folded=sum(folds.values()),
        groups_with_folds=len(folds),
        largest_group_size=max(folds.values()) + 1 if folds else 0,
        active=candidate.active,
        lifecycle=_settle_lifecycle(candidate, previous, day=day.date, limit=max_lifecycle_entries),
    )
    if reuse_draft and ledger.accepts_new_rows(_LEDGER, 1, state_dir=state, identity=identity):
        for held in reversed(ledger.read_registered_day_files(state, _LEDGER, day.date)):
            if held.envelope.identity != identity:
                continue
            data = held.path.read_bytes()
            stored = ledger.load_registered_stored(
                [held.path], ledger=_LEDGER, model=StoryClustersRow,
            )
            if rows_for_model(stored, model=StoryClustersRow) == [row]:
                if held.path.read_bytes() != data:
                    raise ValueError("cluster draft bytes changed during receipt validation")
                completed_writes.record(held.path, data)
                return held.path
    written = ledger.persist(state, [row], ledger=_LEDGER, covers=day.date, identity=identity)
    return written[0] if written else None
