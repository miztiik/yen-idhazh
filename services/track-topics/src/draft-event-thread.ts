/** Which story clusters and links make one event's thread? */
import type { ThreadCluster, ViewEvent } from "@idhazh/common-contracts/schemas/topic-tree-view";
import type { ViewFacts } from "./declare-view-facts";
import type { ViewNames } from "./name-view-records";

export type Thread = Pick<ViewEvent, "clusters" | "clusters_left_out" | "links">;

/** A cluster's reports and their first and last instants, by cluster id. */
export function indexClusters(facts: ViewFacts, names: ViewNames): Map<string, ThreadCluster> {
  const eventOf = new Map(facts.clusters.map(cluster => [cluster.cluster_id, cluster.event_id]));
  const clusters = new Map<string, ThreadCluster>();
  for (const story of facts.stories) {
    const held = clusters.get(story.cluster_id);
    if (held === undefined) {
      const eventId = eventOf.get(story.cluster_id)!;
      clusters.set(story.cluster_id, {
        cluster_id: story.cluster_id, name: names.cluster(story.cluster_id), at: story.published_at,
        last_at: story.published_at, reports: 1, event_id: eventId, event_name: names.event(eventId),
      });
      continue;
    }
    held.reports += 1;
    if (story.published_at < held.at) held.at = story.published_at;
    if (story.published_at > held.last_at) held.last_at = story.published_at;
  }
  return clusters;
}

const byTime = (a: ThreadCluster, b: ThreadCluster) => a.at.localeCompare(b.at) || a.cluster_id.localeCompare(b.cluster_id);

/**
 * The newest clusters of the event, up to the limit, then the other events' clusters a link reaches, newest first
 * and up to the same limit again.
 */
export function draftEventThread(input: {
  eventId: string;
  clusters: ReadonlyMap<string, ThreadCluster>;
  relations: ViewFacts["relations"];
  limit: number;
}): Thread {
  const { eventId, clusters, relations, limit } = input;
  const own = [...clusters.values()].filter(cluster => cluster.event_id === eventId).sort(byTime);
  const kept = new Map(own.slice(-limit).map(cluster => [cluster.cluster_id, cluster]));
  const touching = relations.filter(edge => (kept.has(edge.source_id) || kept.has(edge.target_id))
    && clusters.has(edge.source_id) && clusters.has(edge.target_id));
  const outside = [...new Set(touching.flatMap(edge => [edge.source_id, edge.target_id]))]
    .filter(id => clusters.get(id)!.event_id !== eventId)
    .map(id => clusters.get(id)!).sort(byTime).slice(-limit);
  const shown = new Set([...kept.keys(), ...outside.map(cluster => cluster.cluster_id)]);
  return {
    clusters: [...kept.values(), ...outside].sort(byTime),
    clusters_left_out: own.length - kept.size,
    links: touching.filter(edge => shown.has(edge.source_id) && shown.has(edge.target_id))
      .map(({ kind, source_id, target_id, weight, weight_version }) => ({ kind, source_id, target_id, weight, weight_version }))
      .sort((a, b) => a.source_id.localeCompare(b.source_id) || a.target_id.localeCompare(b.target_id)
        || a.kind.localeCompare(b.kind)),
  };
}
