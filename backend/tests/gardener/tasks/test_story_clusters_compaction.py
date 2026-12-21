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
from idhazh.contracts.base import ServerJob, derive_text_digest, derive_url_key
from idhazh.contracts.digest_day import DigestDay, DigestRunRef
from idhazh.contracts.file_envelope import Period, WriterIdentity
from idhazh.contracts.ledger_index import CompactIndex
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.story_cluster_identity import (
    CLUSTER_UUID_NAMESPACE,
    AcceptedActiveSlice,
    AcceptedKey,
    ActiveCluster,
    LifecycleChange,
)
from idhazh.contracts.story_clusters_row import STORY_CLUSTERS_VERSION, StoryClustersRow
from idhazh.gardener.period_inputs import accepted_story_cluster_days
from idhazh.ledger import live_snapshot
from idhazh.ledger.persist import read_envelope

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


def _settle_lifecycle(
    candidate_lifecycle: tuple[LifecycleChange, ...],
    previous: StoryClustersRow | None,
    day: str,
) -> tuple[LifecycleChange, ...]:
    history = {
        change.cluster_id: change
        for change in (
            previous.lifecycle if previous is not None and previous.date == day else ()
        )
    }
    for change in candidate_lifecycle:
        held = history.get(change.cluster_id)
        if held is not None and held.state != "active":
            continue
        history[change.cluster_id] = change
    return tuple(history[key] for key in sorted(history, key=str))


def _row(
    day: DigestDay,
    cutoff: datetime,
    active: tuple[ActiveCluster, ...] = (),
    lifecycle: tuple[LifecycleChange, ...] = (),
    previous: StoryClustersRow | None = None,
    *,
    base: str = "b" * 40,
    encode_elapsed_ms: float = 12.0,
) -> StoryClustersRow:
    delivery = day.runs[-1].run_id
    assert delivery is not None
    same_day = previous if previous is not None and previous.date == day.date else None
    settled_lifecycle = _settle_lifecycle(lifecycle, previous, day.date)
    return StoryClustersRow(
        version=STORY_CLUSTERS_VERSION,
        date=day.date,
        observation_revision=1 if same_day is None else same_day.observation_revision + 1,
        digest_revision=day.runs[-1].n,
        digest_sha256=derive_text_digest(day.to_json()),
        assembly_git_sha="a" * 40,
        accepted_base=base,
        source_delivery=delivery,
        recipe_sha256="c" * 64,
        items_published=0,
        items_grouping_eligible=0,
        items_folded=0,
        groups_with_folds=0,
        largest_group_size=0,
        active=AcceptedActiveSlice(cutoff=cutoff, clusters=active),
        lifecycle=settled_lifecycle,
        observed_at_utc=cutoff.strftime("%Y-%m-%dT%H:%M:%SZ"),
        multi_outlet_groups_today=0,
        same_outlet_only_groups_today=0,
        faithful_outlet_coverage_sum=0,
        total_outlet_coverage_sum=0,
        groups_with_earlier_outlets_36h=0,
        items_linked_earlier_36h=0,
        boilerplate_collapsed_groups=0,
        items_skipped_missing_time=0,
        items_skipped_other=0,
        merges_by_headline=0,
        merges_by_singleton_cosine=0,
        merges_by_centroid_guard=0,
        merges_by_title_relax=0,
        merges_vetoed_anchor=0,
        merges_vetoed_same_outlet=0,
        merges_vetoed_diameter=0,
        merges_verified_same_event=0,
        merges_rejected_different_event=0,
        merges_deferred_stage2=0,
        active_cluster_count=len(active),
        lifecycle_merged_count=sum(1 for entry in settled_lifecycle if entry.state == "merged"),
        lifecycle_expired_count=sum(1 for entry in settled_lifecycle if entry.state == "expired"),
        encode_elapsed_ms=encode_elapsed_ms,
        cluster_elapsed_ms=2.0,
        verify_elapsed_ms=0.0,
        vector_cache_hits=0,
        vector_cache_misses=0,
    )


def _record(
    state: Path,
    row: StoryClustersRow,
    *,
    run_suffix: str = "42",
    attempt: int = 1,
) -> Path:
    (written,) = ledger.persist(
        state,
        [row],
        ledger=_LEDGER,
        covers=row.date,
        identity=_writer(f"{row.date}-{run_suffix}", attempt),
    )
    return written


def _read_latest(state: Path, through: date) -> StoryClustersRow | None:
    rows = ledger.load_days(
        state, _LEDGER, accepted_story_cluster_days(through, config_dir=CONFIG_DIR),
        model=StoryClustersRow,
    )
    return rows[-1] if rows else None


def test_expired_cluster_and_all_revisions_survive_compaction_in_order(
    tmp_path: Path,
) -> None:
    state = tmp_path / "state"
    born = _OPEN + timedelta(hours=1)
    expired = _cluster("expired", _OPEN)
    merged = _cluster("merged", _OPEN + timedelta(minutes=30))
    survivor = _cluster("survivor", born)
    first = _digest(born, 1)
    initial = (expired, merged, survivor)
    _record(state, _row(
        first, born, initial, tuple(_change(cluster, "active", born) for cluster in initial),
    ))
    base = _read_latest(state, _DAY)
    assert base is not None

    cutoff = expired.expires_at
    ending = _digest(cutoff, 1)
    deaths = (
        _change(expired, "expired", cutoff),
        _change(merged, "merged", cutoff, survivor=survivor),
    )
    raw = _record(state, _row(ending, cutoff, (survivor,), deaths, base), attempt=2)
    run_task(_TASK, tmp_path, today=date(2026, 12, 10))
    assert not raw.exists()
    packed = _read_latest(state, cutoff.date())
    assert packed is not None and packed.observation_revision == 1

    later = survivor.expires_at
    revised = _digest(later, 2)
    late = _record(
        state,
        _row(revised, later, (), (_change(survivor, "expired", later),), packed),
        run_suffix="43",
    )

    pending = _read_latest(state, cutoff.date())
    assert pending is not None and pending.observation_revision == 2
    run_task(_TASK, tmp_path, today=date(2026, 12, 11))
    assert not late.exists()
    revisions = ledger.load_days(state, _LEDGER, [ending.date], model=StoryClustersRow)
    assert [entry.observation_revision for entry in revisions] == [1, 2]
    assert revisions[0] == packed
    observation = revisions[1]
    assert observation == pending
    by_id = {change.cluster_id: change for change in observation.lifecycle}
    assert by_id[expired.cluster_id] == deaths[0]
    assert by_id[merged.cluster_id] == deaths[1]
    assert by_id[survivor.cluster_id].state == "expired"
    assert not observation.active.clusters


def test_multi_revision_cold_and_warm_runs_survive_compaction_and_live_snapshot_in_numeric_order(
    tmp_path: Path,
) -> None:
    state = tmp_path / "state"
    previous: StoryClustersRow | None = None
    for rev in range(1, 12):
        instant = _OPEN + timedelta(minutes=rev * 10)
        day = _digest(instant, rev)
        row = _row(
            day,
            instant,
            previous=previous,
            encode_elapsed_ms=45898.0 if rev == 5 else 215.9,
        )
        _record(state, row, run_suffix=str(rev))
        previous = row

    live_out = tmp_path / "live-out"
    snapshot = live_snapshot.build_live_snapshot(
        state_dir=state, output_dir=live_out, today=_DAY
    )
    live_record = snapshot.index.ledgers[_LEDGER]
    assert len(live_record.days) == 1 and live_record.days[0].rows == 11
    live_file = live_out / "state/live/story-clusters/2026/12/07.parquet"
    live_rows = ledger.load([live_file], model=StoryClustersRow)
    assert [entry.observation_revision for entry in live_rows] == list(range(1, 12))
    assert live_rows[4].encode_elapsed_ms == pytest.approx(45898.0)
    assert live_rows[10].encode_elapsed_ms == pytest.approx(215.9)

    run_task(_TASK, tmp_path, today=date(2026, 12, 9))
    daily_index = CompactIndex.read(ledger.compact_index_path(state, _LEDGER, Period.DAILY))
    assert [entry.rows for entry in daily_index.entries if entry.covers == "2026-12-07"] == [11]
    compacted = ledger.load_days(state, _LEDGER, ["2026-12-07"], model=StoryClustersRow)
    assert [entry.observation_revision for entry in compacted] == list(range(1, 12))
    assert compacted[4].encode_elapsed_ms == pytest.approx(45898.0)
    assert compacted[10].encode_elapsed_ms == pytest.approx(215.9)


def test_acceptance_refuses_incomplete_packed_and_late_raw_evidence(tmp_path: Path) -> None:
    state = tmp_path / "state"
    draft = _digest(_OPEN, 1)
    raw = _record(state, _row(draft, _OPEN))
    run_task(_TASK, tmp_path, today=date(2026, 12, 9))
    assert not raw.exists()
    raw.parent.mkdir(parents=True, exist_ok=True)
    raw.write_bytes(b"unreadable late retry")
    with pytest.raises(ValueError, match="cannot be read"):
        _read_latest(state, _DAY)
    raw.unlink()

    period = ledger.compact_file(state, _LEDGER, Period.DAILY, draft.date)
    assert period is not None
    period.unlink()
    with pytest.raises(ValueError, match="compact files disagree with the index"):
        _read_latest(state, _DAY)


def test_reusing_identical_bytes_and_refusing_conflicting_revisions(tmp_path: Path) -> None:
    state = tmp_path / "state"
    day = _digest(_OPEN, 1)
    first_row = _row(day, _OPEN)
    filed = _record(state, first_row)
    original = filed.read_bytes()
    envelope = read_envelope(filed)
    with completed_writes.collect() as receipt:
        # Re-writing exact bytes at an existing raw path records its receipt without replacing it.
        filed.write_bytes(original)
        completed_writes.record(filed, original)
    assert receipt == {filed.absolute(): hashlib.sha256(original).hexdigest()}
    assert envelope.covers == day.date

    conflicting = _record(state, _row(day, _OPEN, base="d" * 40), run_suffix="99")
    assert conflicting != filed
    assert filed.read_bytes() == original
    (row,) = ledger.load([conflicting], model=StoryClustersRow)
    assert row.observation_revision == 1 and row.accepted_base == "d" * 40
    with pytest.raises(ValueError, match="conflicting observations"):
        _read_latest(state, _DAY)

    payload = row.model_dump(mode="json")
    del payload["active"]["version"]
    with pytest.raises(ValidationError, match="active evidence must declare its version"):
        StoryClustersRow.model_validate(payload)


def test_accepted_window_stops_at_onboarding_and_the_retention_boundary() -> None:
    assert accepted_story_cluster_days(date(2026, 12, 6), config_dir=CONFIG_DIR) == ()
    last_2026 = accepted_story_cluster_days(date(2029, 12, 31), config_dir=CONFIG_DIR)
    first_2027 = accepted_story_cluster_days(date(2030, 1, 1), config_dir=CONFIG_DIR)
    assert (last_2026[0], last_2026[-1]) == ("2026-12-07", "2029-12-31")
    assert (first_2027[0], first_2027[-1]) == ("2027-01-01", "2030-01-01")
