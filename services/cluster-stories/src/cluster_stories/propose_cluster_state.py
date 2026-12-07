"""How are complete event groups bound to caller-accepted canonical UUID evidence?"""

from idhazh.contracts.base import derive_url_key

from cluster_stories.declare_contracts import (
    Cluster,
    ClusterStoriesRequest,
    Recipe,
    Settings,
)
from cluster_stories.declare_uuid_contracts import CandidateClusterIds, CompleteGroup
from cluster_stories.resolve_cluster_ids import resolve_cluster_ids


def propose_cluster_state(
    request: ClusterStoriesRequest,
    groups: tuple[Cluster, ...],
    recipe: Recipe,
    settings: Settings,
) -> CandidateClusterIds:
    articles = {one.article.item_id: one.article for one in request.articles}
    owners: dict[str, tuple[str, int]] = {}
    for index, group in enumerate(groups):
        for item_id in group.full_member_item_ids:
            key = derive_url_key(articles[item_id].source_url)
            claimant = (item_id, index)
            if key not in owners or claimant < owners[key]:
                owners[key] = claimant
    canonical = tuple(
        CompleteGroup(canonical_keys=tuple(sorted(keys)))
        for index in range(len(groups))
        if (keys := [key for key, (_, owner) in owners.items() if owner == index])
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
