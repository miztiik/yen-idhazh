"""Does retained cluster identity survive publication retries and real compaction?"""

from __future__ import annotations

import hashlib
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Final
from uuid import uuid5

import pytest
from pydantic import ValidationError
from support.paths import CONFIG_DIR

from idhazh import completed_writes, ledger
from idhazh.contracts.base import ServerJob, derive_url_key
from idhazh.contracts.digest_day import DigestDay, DigestRunRef
from idhazh.contracts.file_envelope import Period, WriterIdentity
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.story_cluster_identity import (
    CLUSTER_UUID_NAMESPACE,
    AcceptedActiveSlice,
    AcceptedKey,
    ActiveCluster,
    CandidateClusterIds,
    LifecycleChange,
)
from idhazh.contracts.story_clusters_row import StoryClustersRow
from idhazh.ledger import story_clusters_bridge as story_clusters

from ._task import run_task

pytestmark = pytest.mark.contract
_LEDGER: Final = LedgerName.STORY_CLUSTERS
_TASK: Final = "compact-story-clusters"
_DAY: Final = date(2026, 12, 7)
_OPEN: Final = datetime(2026, 12, 7, tzinfo=UTC)


def _cluster(name: str, first: datetime) -> ActiveCluster:
    return ActiveCluster(
        cluster_id=uuid5(CLUSTER_UUID_NAMESPACE, name),
        keys=(AcceptedKey(canonical_key=derive_url_key(f"https://example.org/{name}"),
                          first_accepted_at=first),),
        last_report_at=first,
        expires_at=first + timedelta(hours=36),
    )


def _change(
    cluster: ActiveCluster, state: str, at: datetime, *, survivor: ActiveCluster | None = None,
) -> LifecycleChange:
    return LifecycleChange.model_validate({
        "cluster_id": cluster.cluster_id, "state": state, "changed_at": at,
        "last_report_at": cluster.last_report_at, "expires_at": cluster.expires_at,
        "survivor_id": survivor.cluster_id if survivor is not None else None,
    })


def _digest(cutoff: datetime, revision: int) -> DigestDay:
    day = cutoff.date().isoformat()
    at = cutoff.strftime("%Y-%m-%dT%H:%M:%SZ")
    return DigestDay(
        version=DigestDay.schema_version(),
        date=day, generated_at=at, partial=False, items_planned=0, items_failed=0,
        runs=[
            DigestRunRef(n=n, run_id=f"{day}-{n}", at=at, items_added=0, completed_at=at)
            for n in range(1, revision + 1)
        ], verticals=[], items=[],
    )


def _writer(run_id: str, attempt: int = 1) -> WriterIdentity:
    return WriterIdentity(
        run_id=run_id, attempt=attempt, job=ServerJob.ASSEMBLE, shard=0,
        producer="idhazh.stages.assemble", git_sha="a" * 40,
    )


def _candidate(
    day: DigestDay, cutoff: datetime, active: tuple[ActiveCluster, ...] = (),
    lifecycle: tuple[LifecycleChange, ...] = (), *, base: str = "b" * 40,
) -> CandidateClusterIds:
    delivery = day.runs[-1].run_id
    assert delivery is not None
    return CandidateClusterIds(
        accepted_base=base, source_delivery=delivery, cutoff=cutoff, admitted_fresh_keys=(),
        groups=(), active=AcceptedActiveSlice(cutoff=cutoff, clusters=active), lifecycle=lifecycle,
    )


def _record(
    state: Path, day: DigestDay, candidate: CandidateClusterIds,
    previous: StoryClustersRow | None = None, *, attempt: int = 1,
    limit: int = 10, reuse: bool = False,
) -> Path:
    path = story_clusters.record(
        state, day, day.to_json(), candidate=candidate, previous=previous,
        recipe_sha256="c" * 64, identity=_writer(f"{day.date}-42", attempt),
        max_lifecycle_entries=limit, completed_item_ids=(), reuse_draft=reuse,
    )
    assert path is not None
    return path


def test_expired_cluster_remains_traceable_after_compaction_but_cannot_match(
    tmp_path: Path,
) -> None:
    state = tmp_path / "state"
    born = _OPEN + timedelta(hours=1)
    expired = _cluster("expired", _OPEN)
    merged = _cluster("merged", _OPEN + timedelta(minutes=30))
    survivor = _cluster("survivor", born)
    first = _digest(born, 1)
    initial = (expired, merged, survivor)
    _record(state, first, _candidate(
        first, born, initial, tuple(_change(cluster, "active", born) for cluster in initial),
    ))
    base = story_clusters.read_accepted(state, _DAY, config_dir=CONFIG_DIR)
    assert base is not None

    cutoff = expired.expires_at
    ending = _digest(cutoff, 1)
    deaths = (_change(expired, "expired", cutoff), _change(merged, "merged", cutoff, survivor=survivor))
    raw = _record(state, ending, _candidate(ending, cutoff, (survivor,), deaths), base, attempt=2)
    run_task(_TASK, tmp_path, today=date(2026, 12, 10))
    assert not raw.exists()
    packed = story_clusters.read_accepted(state, cutoff.date(), config_dir=CONFIG_DIR)
    assert packed is not None and packed.observation_revision == 1

    later = survivor.expires_at
    revised = _digest(later, 2)
    proposal = _candidate(revised, later, lifecycle=(_change(survivor, "expired", later),))
    with pytest.raises(ValueError, match="settled lifecycle exceeds"):
        _record(state, revised, proposal, packed, limit=2)
    late = _record(state, revised, proposal, packed)

    # A lower attempt may land a newer accepted observation. The raw revision
    # must win now, not only after Gardener folds it into the already packed day.
    pending = story_clusters.read_accepted(state, cutoff.date(), config_dir=CONFIG_DIR)
    assert pending is not None and pending.observation_revision == 2
    run_task(_TASK, tmp_path, today=date(2026, 12, 11))
    assert not late.exists()
    (observation,) = ledger.load_days(state, _LEDGER, [ending.date], model=StoryClustersRow)
    assert observation == pending
    by_id = {change.cluster_id: change for change in observation.lifecycle}
    assert by_id[expired.cluster_id] == deaths[0]
    assert by_id[merged.cluster_id] == deaths[1]
    assert by_id[survivor.cluster_id].state == "expired"
    assert not observation.active.clusters


def test_acceptance_refuses_incomplete_packed_and_late_raw_evidence(tmp_path: Path) -> None:
    state = tmp_path / "state"
    draft = _digest(_OPEN, 1)
    raw = _record(state, draft, _candidate(draft, _OPEN))
    run_task(_TASK, tmp_path, today=date(2026, 12, 9))
    assert not raw.exists()
    raw.parent.mkdir(parents=True, exist_ok=True)
    raw.write_bytes(b"unreadable late retry")
    with pytest.raises(ValueError, match="cannot be read"):
        story_clusters.read_accepted(state, _DAY, config_dir=CONFIG_DIR)
    raw.unlink()

    period = ledger.compact_file(state, _LEDGER, Period.DAILY, draft.date)
    assert period is not None
    period.unlink()
    with pytest.raises(ValueError, match="compact files disagree with the index"):
        story_clusters.read_accepted(state, _DAY, config_dir=CONFIG_DIR)


def test_reusing_a_local_receipt_never_rebases_or_changes_its_bytes(tmp_path: Path) -> None:
    state = tmp_path / "state"
    day = _digest(_OPEN, 1)
    proposal = _candidate(day, _OPEN)
    filed = _record(state, day, proposal)
    original = filed.read_bytes()
    with completed_writes.collect() as receipt:
        retry = _record(state, day, proposal, reuse=True)
    assert retry == filed and receipt == {filed.absolute(): hashlib.sha256(original).hexdigest()}

    with completed_writes.collect() as receipt:
        regenerated = _record(state, day, _candidate(day, _OPEN, base="d" * 40), reuse=True)
    assert regenerated != filed and set(receipt) == {regenerated.absolute()}
    assert filed.read_bytes() == original
    (row,) = ledger.load([regenerated], model=StoryClustersRow)
    assert row.observation_revision == 1 and row.accepted_base == "d" * 40
    with pytest.raises(ValueError, match="conflicting observations"):
        story_clusters.read_accepted(state, _DAY, config_dir=CONFIG_DIR)

    payload = row.model_dump(mode="json")
    del payload["active"]["version"]
    with pytest.raises(ValidationError, match="active evidence must declare its version"):
        StoryClustersRow.model_validate(payload)


def test_accepted_window_stops_at_onboarding_and_the_retention_boundary() -> None:
    assert story_clusters.accepted_days(date(2026, 12, 6), config_dir=CONFIG_DIR) == ()
    last_2026 = story_clusters.accepted_days(date(2029, 12, 31), config_dir=CONFIG_DIR)
    first_2027 = story_clusters.accepted_days(date(2030, 1, 1), config_dir=CONFIG_DIR)
    assert (last_2026[0], last_2026[-1]) == ("2026-12-07", "2029-12-31")
    assert (first_2027[0], first_2027[-1]) == ("2027-01-01", "2030-01-01")
