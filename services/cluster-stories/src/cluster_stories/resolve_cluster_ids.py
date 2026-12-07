"""How does accepted evidence deterministically become a candidate UUID slice?"""

import json
import math
from datetime import timedelta
from uuid import UUID, uuid5

from idhazh.contracts.story_cluster_identity import (
    CLUSTER_UUID_NAMESPACE,
    AcceptedActiveSlice,
    AcceptedKey,
    ActiveCluster,
    CandidateClusterIds,
    CompleteGroup,
    GroupIdentity,
    LifecycleChange,
    ResolveClusterIdsRequest,
)
from pydantic import TypeAdapter


def resolve_cluster_ids(
    request: ResolveClusterIdsRequest, *, groups: tuple[CompleteGroup, ...], inactivity_hours: float
) -> CandidateClusterIds:
    """Propose changes only; the caller owns eligibility, acceptance and storage.

    ``inactivity_hours`` comes from validated recipe config, never the request.
    Matching is a globally ranked greedy one-to-one allocation, not a maximum
    total-weight assignment. No admissions means no membership settlement.
    """
    if not isinstance(request, ResolveClusterIdsRequest):
        raise TypeError("A native ResolveClusterIdsRequest is required")
    request = ResolveClusterIdsRequest.model_validate(request)
    groups = TypeAdapter(tuple[CompleteGroup, ...]).validate_python(groups, strict=True)
    group_keys = [key for group in groups for key in group.canonical_keys]
    known = {key.canonical_key for cluster in request.accepted.clusters for key in cluster.keys}
    fresh = set(request.admitted_fresh_keys)
    if len(set(group_keys)) != len(group_keys):
        raise ValueError("Complete computed groups must be disjoint")
    if not fresh <= set(group_keys):
        raise ValueError("Every admission must appear in complete computed membership")
    # Replays may include pruned historical keys; they cannot mint or retime.
    if fresh and not set(group_keys) <= known | fresh:
        raise ValueError("Fresh settlement requires complete key acceptance evidence")
    if (
        isinstance(inactivity_hours, bool)
        or not isinstance(inactivity_hours, (int, float))
        or not math.isfinite(inactivity_hours)
        or inactivity_hours <= 0
    ):
        raise ValueError("Inactivity hours must be finite and positive")
    try:
        inactivity = timedelta(hours=inactivity_hours)
    except OverflowError as error:
        raise ValueError("Inactivity is outside the datetime range") from error
    if inactivity <= timedelta(0):
        raise ValueError("Inactivity must resolve to a positive duration")
    for cluster in request.accepted.clusters:
        if cluster.expires_at - cluster.last_report_at != inactivity:
            raise ValueError("Accepted expiry must agree with configured inactivity")

    prior = {cluster.cluster_id: cluster for cluster in request.accepted.clusters}
    live = {cid: cluster for cid, cluster in prior.items() if cluster.expires_at > request.cutoff}
    times = {
        key.canonical_key: key.first_accepted_at
        for cluster in prior.values()
        for key in cluster.keys
    }
    canonical_groups = sorted(tuple(sorted(group.canonical_keys)) for group in groups)
    times.update({key: request.cutoff for key in fresh})
    edges = []
    for cid, cluster in live.items():
        keys = {key.canonical_key for key in cluster.keys}
        for index, group in enumerate(canonical_groups):
            shared = keys.intersection(group)
            if shared:
                edges.append(
                    (
                        -len(shared),
                        min(times[key] for key in shared),
                        str(cid),
                        group,
                        cid,
                        index,
                    )
                )
    edges.sort()
    heirs: dict[UUID, int] = {}
    assigned: dict[int, UUID] = {}
    for _, _, _, _, cid, index in edges:
        if cid not in heirs and index not in assigned:
            heirs[cid] = index
            assigned[index] = cid

    changes = [
        LifecycleChange(
            cluster_id=cid,
            state="expired",
            changed_at=cluster.expires_at,
            last_report_at=cluster.last_report_at,
            expires_at=cluster.expires_at,
        )
        for cid, cluster in prior.items()
        if cid not in live
    ]
    if not fresh:
        # Replay can label an observed heir, but cannot split, merge, revive,
        # mint, or refresh. Expiry still proposes pruning at the deadline.
        active = tuple(live.values())
    else:
        claimants: dict[UUID, list[int]] = {}
        for _, _, _, _, cid, index in edges:
            claimants.setdefault(cid, []).append(index)
        for index, group in enumerate(canonical_groups):
            if index not in assigned and (
                fresh.intersection(group) or any(index in claims for claims in claimants.values())
            ):
                if max(times[key] for key in group) + inactivity <= request.cutoff:
                    # A historical split is not live just because its source
                    # UUID had a newer report in the other branch.
                    continue
                # JSON arrays avoid ambiguous concatenation and are insensitive
                # to input order, anchors, cutoff date and local time zone.
                name = json.dumps(
                    [request.accepted_base, request.source_delivery, group],
                    ensure_ascii=True,
                    separators=(",", ":"),
                )
                cid = uuid5(CLUSTER_UUID_NAMESPACE, name)
                if cid in prior or cid in assigned.values():
                    raise ValueError("Minted UUID collides with accepted or candidate identity")
                assigned[index] = cid

        members: dict[UUID, set[str]] = {
            cid: set(canonical_groups[index]) for index, cid in assigned.items()
        }
        observed = {key for group in canonical_groups for key in group}
        inherited_clocks = {cid: cluster.last_report_at for cid, cluster in live.items()}
        for cid, cluster in live.items():
            claims = claimants.get(cid, [])
            if not claims:
                members[cid] = {key.canonical_key for key in cluster.keys}
                continue
            target = assigned[heirs[cid] if cid in heirs else claims[0]]
            members[target].update(
                key.canonical_key for key in cluster.keys if key.canonical_key not in observed
            )
            if cid not in heirs:
                inherited_clocks[target] = max(inherited_clocks[target], cluster.last_report_at)
                changes.append(
                    LifecycleChange(
                        cluster_id=cid,
                        state="merged",
                        changed_at=request.cutoff,
                        last_report_at=cluster.last_report_at,
                        expires_at=cluster.expires_at,
                        survivor_id=target,
                    )
                )

        active_list = []
        for cid, keys in members.items():
            last = max(times[key] for key in keys)
            last = max(last, inherited_clocks.get(cid, last))
            cluster = ActiveCluster(
                cluster_id=cid,
                keys=tuple(
                    AcceptedKey(canonical_key=key, first_accepted_at=times[key])
                    for key in sorted(keys)
                ),
                last_report_at=last,
                expires_at=last + inactivity,
            )
            active_list.append(cluster)
            old = live.get(cid)
            if old is None or (
                {key.canonical_key for key in old.keys} != keys or old.last_report_at != last
            ):
                changes.append(
                    LifecycleChange(
                        cluster_id=cid,
                        state="active",
                        changed_at=request.cutoff,
                        last_report_at=last,
                        expires_at=cluster.expires_at,
                    )
                )
        active = tuple(active_list)

    # Canonical ordering covers the entire reply, including untouched evidence.
    canonical_active = tuple(
        ActiveCluster(
            cluster_id=cluster.cluster_id,
            keys=tuple(sorted(cluster.keys, key=lambda key: key.canonical_key)),
            last_report_at=cluster.last_report_at,
            expires_at=cluster.expires_at,
        )
        for cluster in sorted(active, key=lambda cluster: str(cluster.cluster_id))
    )
    return CandidateClusterIds(
        accepted_base=request.accepted_base,
        source_delivery=request.source_delivery,
        cutoff=request.cutoff,
        admitted_fresh_keys=tuple(sorted(fresh)),
        groups=tuple(
            GroupIdentity(canonical_keys=group, cluster_id=assigned.get(index))
            for index, group in enumerate(canonical_groups)
        ),
        active=AcceptedActiveSlice(cutoff=request.cutoff, clusters=canonical_active),
        lifecycle=tuple(sorted(changes, key=lambda change: str(change.cluster_id))),
    )
