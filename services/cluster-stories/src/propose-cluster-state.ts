/** How are complete event groups bound to caller-accepted canonical URL evidence? */
import { deriveUrlKey } from "@idhazh/common-contracts";
import { ClusterInputError } from "./cluster-errors";
import type { Cluster, ClusterStoriesRequest, Recipe, Settings } from "./declare-cluster-contracts";
import { compareIdentities, type ActiveCluster, type CandidateClusterIds } from "./declare-cluster-identity";
import { resolveClusterIds } from "./resolve-cluster-ids";

interface Claim {
  day: string;
  run: number;
  itemId: string;
  groupIndex: number;
}

function compareClaims(left: Claim, right: Claim): number {
  return compareIdentities(left.day, right.day) || left.run - right.run
    || compareIdentities(left.itemId, right.itemId) || left.groupIndex - right.groupIndex;
}

function countKeys(clusters: readonly ActiveCluster[]): number {
  return clusters.reduce((count, cluster) => count + cluster.keys.length, 0);
}

export function proposeClusterState(
  request: ClusterStoriesRequest,
  groups: Cluster[],
  recipe: Recipe,
  settings: Settings,
): CandidateClusterIds {
  const articles = new Map(request.articles.map(placement => [placement.article.item_id, placement]));
  const fresh = new Set(request.uuid.admitted_fresh_keys);
  const known = new Set(request.uuid.accepted.clusters.flatMap(cluster =>
    cluster.keys.map(key => key.canonical_key)
  ));
  const owners = new Map<string, Claim>();
  for (const [groupIndex, group] of groups.entries()) {
    for (const itemId of group.full_member_item_ids) {
      const placement = articles.get(itemId);
      if (placement === undefined) throw new ClusterInputError("Computed group must reference a placement in the window");
      const key = deriveUrlKey(placement.article.source_url);
      // Unaccepted retained articles may affect coverage but cannot acquire a clock.
      if (fresh.size && !known.has(key) && !fresh.has(key)) continue;
      const claim = { day: placement.day, run: placement.article.introduced_by_run, itemId, groupIndex };
      const previous = owners.get(key);
      if (previous === undefined || compareClaims(claim, previous) < 0) owners.set(key, claim);
    }
  }

  const byGroup = new Map<number, string[]>();
  for (const [key, { groupIndex }] of owners) {
    const keys = byGroup.get(groupIndex);
    if (keys === undefined) byGroup.set(groupIndex, [key]);
    else keys.push(key);
  }
  if (countKeys(request.uuid.accepted.clusters) > settings.max_active_keys) {
    throw new ClusterInputError("Accepted UUID evidence exceeds its configured bound");
  }
  const candidate = resolveClusterIds(
    request.uuid,
    [...byGroup.values()].map(canonical_keys => ({ canonical_keys })),
    recipe.inactivity_hours,
  );
  if (countKeys(candidate.active.clusters) > settings.max_active_keys
    || candidate.lifecycle.length > settings.max_lifecycle_entries) {
    throw new ClusterInputError("Candidate UUID evidence exceeds its configured bound");
  }
  return candidate;
}
