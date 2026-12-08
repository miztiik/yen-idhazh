"""How are complete event groups bound to caller-accepted canonical UUID evidence?"""

from datetime import date

from idhazh.contracts.base import derive_url_key
from idhazh.contracts.story_cluster_identity import CandidateClusterIds, CompleteGroup

from cluster_stories.declare_contracts import (
    Cluster,
    ClusterStoriesRequest,
    Recipe,
    Settings,
)
from cluster_stories.resolve_cluster_ids import resolve_cluster_ids


def propose_cluster_state(
    request: ClusterStoriesRequest,
    groups: tuple[Cluster, ...],
    recipe: Recipe,
    settings: Settings,
) -> CandidateClusterIds:
    articles = {one.article.item_id: one for one in request.articles}
    fresh = set(request.uuid.admitted_fresh_keys)
    known = {
        key.canonical_key for cluster in request.uuid.accepted.clusters for key in cluster.keys
    }
    owners: dict[str, tuple[date, int, str, int]] = {}
    for index, group in enumerate(groups):
        for item_id in group.full_member_item_ids:
            placement = articles[item_id]
            key = derive_url_key(placement.article.source_url)
            # A retained article can affect reader coverage without inventing
            # an acceptance time for it at cutover or after UUID expiry.
            if fresh and key not in known and key not in fresh:
                continue
            claimant = (placement.day, placement.article.introduced_by_run, item_id, index)
            if key not in owners or claimant < owners[key]:
                owners[key] = claimant
    by_group: dict[int, list[str]] = {}
    for key, (*_, owner) in owners.items():
        by_group.setdefault(owner, []).append(key)
    canonical = tuple(
        CompleteGroup(canonical_keys=tuple(sorted(by_group[index]))) for index in sorted(by_group)
    )
    if sum(len(one.keys) for one in request.uuid.accepted.clusters) > settings.max_active_keys:
        raise ValueError("Accepted UUID evidence exceeds its configured bound")
    candidate = resolve_cluster_ids(
        request.uuid, groups=canonical, inactivity_hours=recipe.inactivity_hours
    )
    if (
        sum(len(one.keys) for one in candidate.active.clusters) > settings.max_active_keys
        or len(candidate.lifecycle) > settings.max_lifecycle_entries
    ):
        raise ValueError("Candidate UUID evidence exceeds its configured bound")
    return candidate
