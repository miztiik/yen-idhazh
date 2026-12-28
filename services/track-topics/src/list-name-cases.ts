/** Which headlines the namer never read can test whether each topic's name covers its topic, and no other? */
import { createHash } from "node:crypto";
import { cosine } from "./compare-vectors";
import type { Topic, TopicMap } from "./declare-topic-contracts";
import { isHeldOut } from "./hold-out-headlines";
import { listTopicClusters, type TopicCluster } from "./list-topic-clusters";
import type { CaseStratum, CaseUnit } from "./list-tree-candidates";

const rank = (seed: string, key: string) => createHash("sha256").update(`${seed}|${key}`).digest("hex");

/**
 * For each passed name, one held-out headline of its topic, and a foil: one of the nearest topic's, which a vague
 * name would cover too.
 */
export function listNameStrata(
  map: Pick<TopicMap, "topics" | "story_groups" | "stories" | "events">, seed: string, auditShare: number,
): CaseStratum[] {
  const held = new Map([...listTopicClusters(map)]
    .map(([topic, clusters]) => [topic, clusters.filter(cluster => isHeldOut(cluster.key, auditShare))] as const));
  const eventOf = new Map(map.events.flatMap(event => event.group_ids.map(id => [id, event.event_id] as const)));
  const question = (topic: Topic, clusters: readonly TopicCluster[], role: "held_out" | "foil"): CaseUnit => ({
    key: topic.topic_key,
    build: () => {
      const seeded = `${seed}|${topic.topic_key}|${role}`;
      const [cluster] = [...clusters].sort((a, b) => rank(seeded, a.key).localeCompare(rank(seeded, b.key)));
      return [{
        task: "name_coverage", topic_name: topic.label, features: [], day_gap: 0,
        subjects: [{ story: cluster!.stories[0]!, role, story_cluster_id: cluster!.group_id,
          event_id: eventOf.get(cluster!.group_id) ?? null }],
      }];
    },
  });
  const named = map.topics.filter(topic => topic.label_check === "passed");
  const own = named.flatMap(topic => {
    const clusters = held.get(topic.topic_id)!;
    return clusters.length === 0 ? [] : [question(topic, clusters, "held_out")];
  });
  const foils = named.flatMap(topic => {
    const nearest = map.topics.filter(other => other !== topic && held.get(other.topic_id)!.length > 0)
      .sort((a, b) => cosine(topic.centroid, b.centroid) - cosine(topic.centroid, a.centroid))[0];
    return nearest === undefined ? [] : [question(topic, held.get(nearest.topic_id)!, "foil")];
  });
  return [["name", own] as const, ["foil", foils] as const]
    .flatMap(([name, units]) => units.length === 0 ? [] : [{ pool: name, name, size: 1, units }]);
}
