"""Does the real stateless reducer preserve accepted UUID identity and clocks?"""

import json
from datetime import UTC, datetime, timedelta, timezone
from itertools import permutations
from uuid import UUID, uuid5

import pytest
from idhazh.contracts.story_cluster_identity import (
    CLUSTER_UUID_NAMESPACE,
    SCHEMA_VERSION,
    AcceptedActiveSlice,
    AcceptedKey,
    ActiveCluster,
    CandidateClusterIds,
    CompleteGroup,
    LifecycleChange,
    ResolveClusterIdsRequest,
)
from pydantic import ValidationError

from cluster_stories.resolve_cluster_ids import resolve_cluster_ids

T0 = datetime(2026, 12, 6, 23, tzinfo=UTC)
HOURS = 36.0
A, B, C = (UUID(int=value) for value in (1, 2, 3))


def cluster(cid, *keys, at=T0):
    members = tuple(
        AcceptedKey(canonical_key=key, first_accepted_at=when)
        for key, when in (entry if isinstance(entry, tuple) else (entry, at) for entry in keys)
    )
    last = max(member.first_accepted_at for member in members)
    return ActiveCluster(
        cluster_id=cid,
        keys=members,
        last_report_at=last,
        expires_at=last + timedelta(hours=HOURS),
    )


def request(
    *,
    clusters=(),
    fresh=(),
    cutoff=T0,
    base_cutoff=T0,
    base="accepted-base",
    delivery="source-delivery",
):
    return ResolveClusterIdsRequest(
        accepted_base=base,
        source_delivery=delivery,
        cutoff=cutoff,
        admitted_fresh_keys=tuple(fresh),
        accepted=AcceptedActiveSlice(cutoff=base_cutoff, clusters=tuple(clusters)),
    )


def reduce(groups=(), **kwargs):
    return resolve_cluster_ids(
        request(**kwargs),
        groups=tuple(CompleteGroup(canonical_keys=tuple(keys)) for keys in groups),
        inactivity_hours=HOURS,
    )


def test_mint_protocol_json_roundtrip_and_order_independence():
    first = reduce([("z", "a")], fresh=("z", "a"))
    reordered = reduce([("a", "z")], fresh=("a", "z"))
    assert first == reordered
    expected = uuid5(
        CLUSTER_UUID_NAMESPACE,
        json.dumps(["accepted-base", "source-delivery", ["a", "z"]], separators=(",", ":")),
    )
    assert first.groups[0].cluster_id == expected
    assert expected.version == 5
    assert first.active.clusters[0].keys[0].first_accepted_at == T0
    assert first.lifecycle[0].state == "active"
    assert CandidateClusterIds.model_validate_json(first.model_dump_json()) == first
    wire = json.loads(first.model_dump_json())
    assert wire["version"] == SCHEMA_VERSION
    assert wire["groups"][0]["cluster_id"] == str(expected)
    assert set(wire["lifecycle"][0]) == {
        "cluster_id",
        "state",
        "changed_at",
        "last_report_at",
        "expires_at",
        "survivor_id",
    }
    assert reduce([("a", "z")], fresh=("a", "z"), base="different").groups != first.groups
    assert reduce([("a", "z")], fresh=("a", "z"), delivery="different").groups != first.groups


def test_uuid_does_not_depend_on_cutoff_or_timezone():
    first = reduce([("a",)], fresh=("a",))
    next_day = reduce([("a",)], fresh=("a",), cutoff=T0 + timedelta(hours=2))
    assert first.groups == next_day.groups
    local = T0.astimezone(timezone(timedelta(hours=5, minutes=30)))
    assert reduce([("a",)], fresh=("a",), cutoff=local) == first


def test_anchor_change_and_utc_rollover_extend_the_existing_uuid():
    old = cluster(A, "old-anchor")
    cutoff = T0 + timedelta(hours=2)
    result = reduce(
        [("new-anchor", "old-anchor")], clusters=(old,), fresh=("new-anchor",), cutoff=cutoff
    )
    assert result.groups[0].cluster_id == A
    assert result.active.clusters[0].last_report_at == cutoff
    assert result.active.clusters[0].expires_at == cutoff + timedelta(hours=HOURS)
    assert {key.canonical_key: key.first_accepted_at for key in result.active.clusters[0].keys} == {
        "old-anchor": T0,
        "new-anchor": cutoff,
    }


@pytest.mark.parametrize("elapsed,live", [(35.999, True), (36, False), (37, False)])
def test_expiry_excludes_at_equality_and_reports_deadline(elapsed, live):
    old = cluster(A, "a")
    result = reduce([("a",)], clusters=(old,), cutoff=T0 + timedelta(hours=elapsed))
    assert bool(result.active.clusters) is live
    assert result.groups[0].cluster_id == (A if live else None)
    if live:
        assert result.active.clusters == (old,)
        assert result.lifecycle == ()
    else:
        assert result.lifecycle == (
            LifecycleChange(
                cluster_id=A,
                state="expired",
                changed_at=old.expires_at,
                last_report_at=T0,
                expires_at=old.expires_at,
            ),
        )


def test_replay_neither_refreshes_nor_splits_merges_or_revives():
    one = cluster(A, "a", "b")
    two = cluster(B, "c")
    for groups in ([("a",), ("b",), ("c",)], [("a", "b", "c")], [("unknown",)]):
        result = reduce(groups, clusters=(two, one), cutoff=T0 + timedelta(hours=1))
        assert result.active.clusters == (one, two)
        assert result.lifecycle == ()
    empty = reduce([("pruned-historical-key",)], cutoff=T0 + timedelta(hours=40))
    assert empty.groups[0].cluster_id is None
    assert empty.active.clusters == ()
    assert empty.lifecycle == ()


def test_landed_retry_adds_no_admission_and_keeps_clocks():
    initial = reduce([("a",)], fresh=("a",))
    landed = resolve_cluster_ids(
        ResolveClusterIdsRequest(
            accepted_base="landed-base",
            source_delivery="source-delivery",
            cutoff=T0 + timedelta(hours=1),
            admitted_fresh_keys=(),
            accepted=initial.active,
        ),
        groups=(CompleteGroup(canonical_keys=("a",)),),
        inactivity_hours=HOURS,
    )
    assert landed.active.clusters == initial.active.clusters
    assert landed.groups == initial.groups
    assert landed.lifecycle == ()


def test_late_new_report_after_expiry_mints_different_uuid_without_retiming_old_key():
    old = cluster(A, "old")
    cutoff = T0 + timedelta(hours=37)
    result = reduce([("old", "late")], clusters=(old,), fresh=("late",), cutoff=cutoff)
    new = result.active.clusters[0]
    assert new.cluster_id != A
    assert new.last_report_at == cutoff
    assert new.keys == (
        AcceptedKey(canonical_key="late", first_accepted_at=cutoff),
        AcceptedKey(canonical_key="old", first_accepted_at=T0),
    )
    assert {change.state for change in result.lifecycle} == {"active", "expired"}


def test_unrelated_admission_cannot_revive_an_expired_group():
    result = reduce(
        [("old",), ("new",)],
        clusters=(cluster(A, "old"),),
        fresh=("new",),
        cutoff=T0 + timedelta(hours=36),
    )
    assert result.groups[1].cluster_id is None  # Sorted groups are new, old.
    assert len(result.active.clusters) == 1
    assert result.active.clusters[0].cluster_id != A
    assert {key.canonical_key for key in result.active.clusters[0].keys} == {"new"}


def test_merge_most_shared_keys_survives_and_retains_unobserved_keys():
    one = cluster(A, "a", "b", "unobserved-a")
    two = cluster(B, "c", "unobserved-b")
    untouched = cluster(C, "untouched")
    cutoff = T0 + timedelta(hours=1)
    result = reduce(
        [("a", "b", "c", "fresh")], clusters=(one, two, untouched), fresh=("fresh",), cutoff=cutoff
    )
    assert result.groups[0].cluster_id == A
    survivor, kept = result.active.clusters
    assert kept == untouched
    assert {key.canonical_key for key in survivor.keys} == {
        "a",
        "b",
        "c",
        "fresh",
        "unobserved-a",
        "unobserved-b",
    }
    assert survivor.last_report_at == cutoff
    assert result.lifecycle == (
        LifecycleChange(
            cluster_id=A,
            state="active",
            changed_at=cutoff,
            last_report_at=cutoff,
            expires_at=cutoff + timedelta(hours=HOURS),
        ),
        LifecycleChange(
            cluster_id=B,
            state="merged",
            changed_at=cutoff,
            last_report_at=T0,
            expires_at=two.expires_at,
            survivor_id=A,
        ),
    )


def test_earliest_shared_acceptance_precedes_uuid_tie_break():
    one = cluster(A, ("a", T0))
    two = cluster(B, ("b", T0 - timedelta(hours=1)))
    result = reduce([("a", "b", "new")], clusters=(one, two), fresh=("new",))
    assert result.groups[0].cluster_id == B
    tie = reduce([("a", "b", "new")], clusters=(one, cluster(B, "b")), fresh=("new",))
    assert tie.groups[0].cluster_id == A


def test_split_heir_uses_sorted_group_keys_and_new_uuid_keeps_acceptance_times():
    old = cluster(A, "b", "a", "unobserved")
    cutoff = T0 + timedelta(hours=1)
    result = reduce([("b",), ("a",), ("new",)], clusters=(old,), fresh=("new",), cutoff=cutoff)
    ids = {group.canonical_keys: group.cluster_id for group in result.groups}
    assert ids[("a",)] == A
    assert ids[("b",)] not in (None, A)
    split = next(item for item in result.active.clusters if item.cluster_id == ids[("b",)])
    assert split.last_report_at == T0
    assert split.expires_at == old.expires_at
    assert split.keys == (AcceptedKey(canonical_key="b", first_accepted_at=T0),)
    heir = next(item for item in result.active.clusters if item.cluster_id == A)
    assert {key.canonical_key for key in heir.keys} == {"a", "unobserved"}
    assert heir.last_report_at == T0


def test_global_one_to_one_matching_and_unobserved_keys_follow_the_heir():
    one = cluster(A, "a", "b", "c", "hidden-a")
    two = cluster(B, "d", "e", "hidden-b")
    groups = [("a", "b", "d", "e"), ("c", "new")]
    expected = reduce(groups, clusters=(one, two), fresh=("new",))
    assert [group.cluster_id for group in expected.groups] == [A, expected.groups[1].cluster_id]
    assert expected.groups[1].cluster_id != B
    assert next(change for change in expected.lifecycle if change.cluster_id == B).survivor_id == A
    assert "hidden-b" in {key.canonical_key for key in expected.active.clusters[0].keys}
    for ordering in permutations(groups):
        for state in permutations((one, two)):
            assert reduce(ordering, clusters=state, fresh=("new",)) == expected


def test_id_with_an_heir_is_not_retired_when_another_group_also_claims_it():
    one = cluster(A, "a", "b", "x", "hidden-a")
    two = cluster(B, "c", "d", "hidden-b")
    result = reduce([("a", "c", "d"), ("b", "x", "new")], clusters=(one, two), fresh=("new",))
    assert {group.cluster_id for group in result.groups} == {A, B}
    assert all(change.state == "active" for change in result.lifecycle)
    assert {key.canonical_key for item in result.active.clusters for key in item.keys} == {
        "a",
        "b",
        "x",
        "c",
        "d",
        "new",
        "hidden-a",
        "hidden-b",
    }


def test_split_does_not_rewind_surviving_clock_or_revive_historical_branch():
    old = cluster(A, ("a", T0 - timedelta(hours=35)), ("b", T0))
    cutoff = T0 + timedelta(hours=2)
    result = reduce([("a",), ("b",), ("new",)], clusters=(old,), fresh=("new",), cutoff=cutoff)
    # Earliest acceptance chooses a as heir; its UUID keeps its already
    # accepted clock, while the new b branch inherits b's actual report time.
    heir = next(item for item in result.active.clusters if item.cluster_id == A)
    assert heir.last_report_at == T0
    assert heir.keys[0].first_accepted_at == T0 - timedelta(hours=35)
    assert all(item.last_report_at <= cutoff for item in result.active.clusters)
    # Stronger overlap puts the heir on the recent branch. The stale branch
    # must not be minted with a fabricated fresh acceptance.
    old = cluster(A, ("a", T0 - timedelta(hours=35)), "b", "c")
    stale = reduce([("a",), ("b", "c"), ("new",)], clusters=(old,), fresh=("new",), cutoff=cutoff)
    assert stale.groups[0].cluster_id is None
    assert stale.groups[1].cluster_id == A


def test_merge_keeps_survivor_clock_when_newest_merged_key_goes_to_another_heir():
    old_time = T0 - timedelta(hours=2)
    one = cluster(A, ("a", old_time), ("b", old_time))
    two = cluster(B, ("c", old_time), ("d", T0))
    three = cluster(C, ("e", old_time), ("f", old_time))
    result = reduce(
        [("a", "b", "c"), ("d", "e", "f"), ("new",)],
        clusters=(one, two, three),
        fresh=("new",),
        cutoff=T0 + timedelta(hours=1),
    )
    survivor = next(item for item in result.active.clusters if item.cluster_id == A)
    assert survivor.last_report_at == T0
    assert max(key.first_accepted_at for key in survivor.keys) == old_time
    assert next(change for change in result.lifecycle if change.cluster_id == B).survivor_id == A


@pytest.mark.parametrize("hours", [0, -1, True, "36", float("inf"), float("nan"), 1e-20, 1e100])
def test_invalid_config_duration_is_rejected(hours):
    with pytest.raises(ValueError):
        resolve_cluster_ids(request(), groups=(), inactivity_hours=hours)


def test_accepted_expiry_must_agree_with_config():
    with pytest.raises(ValueError, match="configured inactivity"):
        resolve_cluster_ids(request(clusters=(cluster(A, "a"),)), groups=(), inactivity_hours=12.0)


@pytest.mark.parametrize(
    "groups,fresh",
    [
        ([("a",)], ("a",)),
        ([("new",)], ("new", "new")),
        ([("new",)], ("missing",)),
        ([("new", "unknown")], ("new",)),
        ([("a",), ("a", "new")], ("new",)),
        ([("new", "new")], ("new",)),
    ],
)
def test_invalid_or_incomplete_admissions_are_rejected(groups, fresh):
    with pytest.raises(ValueError):
        reduce(groups, clusters=(cluster(A, "a"),), fresh=fresh)


def test_future_cutoff_and_invalid_active_state_are_rejected():
    with pytest.raises(ValidationError):
        request(cutoff=T0 - timedelta(seconds=1))
    with pytest.raises(ValidationError):
        request(clusters=(cluster(A, "future", at=T0 + timedelta(seconds=1)),))
    with pytest.raises(ValidationError):
        request(clusters=(cluster(A, "expired", at=T0 - timedelta(hours=36)),))
    with pytest.raises(ValidationError):
        request(clusters=(cluster(A, "a"), cluster(A, "b")))
    with pytest.raises(ValidationError):
        request(clusters=(cluster(A, "a"), cluster(B, "a")))
    with pytest.raises(ValidationError):
        ActiveCluster(
            cluster_id=A,
            keys=cluster(A, "a").keys,
            last_report_at=T0 - timedelta(seconds=1),
            expires_at=T0 + timedelta(hours=36),
        )


def test_contracts_are_strict_frozen_extra_forbid_and_aware():
    native = request()
    for changes in (
        {"cutoff": T0.replace(tzinfo=None)},
        {"accepted_base": 123},
        {"source_delivery": " padded "},
        {"unexpected": "value"},
        {"version": "2026-12-05"},
        {"admitted_fresh_keys": ["a"]},
    ):
        with pytest.raises(ValidationError):
            ResolveClusterIdsRequest.model_validate({**dict(native), **changes})
    with pytest.raises(ValidationError):
        native.cutoff = T0
    with pytest.raises(ValidationError):
        AcceptedKey(canonical_key="a", first_accepted_at=T0.isoformat())
    with pytest.raises(ValidationError):
        ActiveCluster(
            cluster_id=str(A),
            keys=cluster(A, "a").keys,
            last_report_at=T0,
            expires_at=T0 + timedelta(hours=36),
        )
    assert ResolveClusterIdsRequest.model_validate_json(native.model_dump_json()) == native
    assert ResolveClusterIdsRequest.model_json_schema()["additionalProperties"] is False
    assert (
        CandidateClusterIds.model_json_schema()["$defs"]["LifecycleChange"]["additionalProperties"]
        is False
    )


@pytest.mark.parametrize(
    "changes",
    [
        {"survivor_id": B},
        {"changed_at": T0 + timedelta(hours=1)},
        {"expires_at": T0},
        {"state": "merged"},
        {"canonical_keys": ("secret",)},
    ],
)
def test_lifecycle_rejects_inconsistent_or_key_bearing_changes(changes):
    with pytest.raises(ValidationError):
        LifecycleChange.model_validate(
            {
                "cluster_id": A,
                "state": "expired",
                "changed_at": T0 + timedelta(hours=36),
                "last_report_at": T0,
                "expires_at": T0 + timedelta(hours=36),
                **changes,
            }
        )


def test_candidate_refuses_dangling_ids_and_future_changes():
    candidate = reduce([("a",)], fresh=("a",))
    raw = candidate.model_dump(mode="python")
    raw["groups"] = ({"canonical_keys": ("a",), "cluster_id": B},)
    with pytest.raises(ValidationError):
        CandidateClusterIds.model_validate(raw)
    raw = candidate.model_dump(mode="python")
    raw["cutoff"] = T0 + timedelta(seconds=1)
    with pytest.raises(ValidationError):
        CandidateClusterIds.model_validate(raw)
    raw = candidate.model_dump(mode="python")
    raw["lifecycle"][0]["last_report_at"] = T0 - timedelta(seconds=1)
    with pytest.raises(ValidationError):
        CandidateClusterIds.model_validate(raw)
    raw = candidate.model_dump(mode="python")
    raw["lifecycle"][0]["changed_at"] = T0 + timedelta(seconds=1)
    with pytest.raises(ValidationError):
        CandidateClusterIds.model_validate(raw)
    raw = candidate.model_dump(mode="python")
    raw["active"]["clusters"][0]["keys"][0]["first_accepted_at"] = T0 - timedelta(seconds=1)
    with pytest.raises(ValidationError):
        CandidateClusterIds.model_validate(raw)


def test_request_cannot_smuggle_membership_and_computed_groups_are_strict():
    with pytest.raises(ValidationError):
        ResolveClusterIdsRequest.model_validate({**dict(request()), "groups": ()})
    with pytest.raises(ValidationError):
        resolve_cluster_ids(
            request(fresh=("a",)),
            groups=[CompleteGroup(canonical_keys=("a",))],
            inactivity_hours=HOURS,
        )
    forged = CompleteGroup.model_construct(canonical_keys=("a", "a"))
    with pytest.raises(ValidationError):
        resolve_cluster_ids(request(), groups=(forged,), inactivity_hours=HOURS)
