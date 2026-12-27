/** Which story cluster holds each story, given what each day's latest observation recorded? */
import type { ActiveCluster, LifecycleChange } from "@idhazh/common-contracts";
import type { MembershipPayload } from "./declare-tree-stage-contracts";

export type ClusterObservation = {
  day: string;
  clusters: readonly ActiveCluster[];
  lifecycle: readonly LifecycleChange[];
};

export type ClusterMembership = {
  /** Canonical URL key -> the cluster holding it in the newest observation that does, after merges. */
  clusterOf: ReadonlyMap<string, string>;
  /** Canonical URL key -> the instant the service first accepted it. */
  acceptedAt: ReadonlyMap<string, string>;
  /** Merged cluster ID -> the cluster that finally survives it. */
  mergedInto: ReadonlyMap<string, string>;
};

/** `observations` run from the newest day back. */
export function resolveClusterMembership(observations: readonly ClusterObservation[]): ClusterMembership {
  const survivor = new Map<string, string>();
  for (const { lifecycle } of observations) {
    for (const change of lifecycle) {
      if (change.state === "merged" && !survivor.has(change.cluster_id)) survivor.set(change.cluster_id, change.survivor_id!);
    }
  }
  const final = (id: string) => {
    const seen = new Set([id]);
    let current = id;
    while (survivor.has(current) && !seen.has(survivor.get(current)!)) {
      current = survivor.get(current)!;
      seen.add(current);
    }
    return current;
  };
  const clusterOf = new Map<string, string>();
  const acceptedAt = new Map<string, string>();
  for (const { clusters } of observations) {
    for (const cluster of clusters) {
      for (const { canonical_key: key, first_accepted_at } of cluster.keys) {
        if (!clusterOf.has(key)) clusterOf.set(key, final(cluster.cluster_id));
        const at = new Date(first_accepted_at).toISOString();
        if (!acceptedAt.has(key) || at < acceptedAt.get(key)!) acceptedAt.set(key, at);
      }
    }
  }
  return { clusterOf, acceptedAt, mergedInto: new Map([...survivor.keys()].map(id => [id, final(id)])) };
}

export const encodeMembership = ({ clusterOf, acceptedAt, mergedInto }: ClusterMembership): MembershipPayload => ({
  keys: [...clusterOf].map(([url_key, cluster_id]) => ({ url_key, cluster_id, accepted_at: acceptedAt.get(url_key)! })),
  merged: [...mergedInto].map(([cluster_id, survivor_id]) => ({ cluster_id, survivor_id })),
});

export const decodeMembership = ({ keys, merged }: MembershipPayload): ClusterMembership => ({
  clusterOf: new Map(keys.map(key => [key.url_key, key.cluster_id])),
  acceptedAt: new Map(keys.map(key => [key.url_key, key.accepted_at])),
  mergedInto: new Map(merged.map(row => [row.cluster_id, row.survivor_id])),
});
