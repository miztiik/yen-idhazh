/** Which follows and related edges, changes and judge questions does one run write for the clusters it changed? */
import { canonicalSimilarityJson } from "@idhazh/common-contracts/similarity-judge/canonical-json";
import type { TreeChange } from "@idhazh/common-contracts";
import type { GraphEdge, GraphEdgeInput } from "@idhazh/store-graph/contracts";
import { createHash } from "node:crypto";
import type { GraphClient } from "./call-graph-api";
import type { VectorClient } from "./call-vector-api";
import { mergeNames } from "./count-shared-names";
import type { Story } from "./declare-topic-contracts";
import type { TopicTree } from "./declare-topic-tree";
import { RelationEvidenceSchema } from "./declare-tree-records";
import type { RunVectors } from "./hold-run-vectors";
import {
  linkStoryClusters, relationKey, type LinkableCluster, type Relation, type RelationRule,
} from "./link-story-clusters";
import type { Membership } from "./map-tree-records";
import { actionHappened, spanActionDays } from "./read-fact-spans";
import type { ReadStoryNotes } from "./read-story-notes";
import { createChangeLog } from "./record-graph-changes";
import { findCandidateEvents } from "./retrieve-candidate-events";
import { weighClusterNameRarity } from "./weigh-shared-entities";

/** Weights and changes name the rule they came from. */
export const nameRelationRule = (rule: RelationRule) =>
  `relation-${createHash("sha256").update(canonicalSimilarityJson(rule, false)).digest("hex").slice(0, 12)}`;

export type RunRelations = {
  /** Edges to write and to retire. */
  edges: GraphEdgeInput[];
  changes: TreeChange[];
  /** Pairs linked for the first time, for tonight's judge questions. */
  linked: Relation[];
};

/** Clusters that gained or lost a story since the tree was loaded, or whose stories got facts, oldest first. */
function listTouchedClusters(
  tree: TopicTree, stored: ReadonlyMap<string, Membership>, lateFacts: Iterable<string>,
): string[] {
  const touched = new Set<string>();
  for (const story of tree.stories.values()) {
    const before = stored.get(story.id)?.target_id;
    if (before === story.cluster_id) continue;
    touched.add(story.cluster_id);
    if (before !== undefined && tree.clusters.has(before)) touched.add(before);
  }
  for (const id of lateFacts) {
    const story = tree.stories.get(id);
    if (story !== undefined) touched.add(story.cluster_id);
  }
  return [...touched].map(id => tree.clusters.get(id)!)
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)).map(cluster => cluster.id);
}

/** Cluster -> the clusters holding the earlier tellings its published stories name. */
function listEarlierTellings(tree: TopicTree, published: ReadonlyMap<string, Story>): Map<string, Set<string>> {
  const earlier = new Map<string, Set<string>>();
  for (const story of published.values()) {
    const own = tree.stories.get(story.story_id)?.cluster_id;
    if (own === undefined) continue;
    for (const id of story.ran_earlier) {
      const other = tree.stories.get(id)?.cluster_id;
      if (other !== undefined && other !== own) earlier.set(own, (earlier.get(own) ?? new Set()).add(other));
    }
  }
  return earlier;
}

const readRelation = (edge: GraphEdge): Relation => ({
  kind: edge.kind as Relation["kind"], source_id: edge.source_id, target_id: edge.target_id, weight: edge.weight!,
  evidence: RelationEvidenceSchema.parse(edge.evidence),
});

export async function relateTouchedClusters(input: {
  tree: TopicTree;
  graph: Pick<GraphClient, "readRelations">;
  vectors: Pick<VectorClient, "search">;
  run: RunVectors;
  /** Memberships as loaded, before the run changed anything. */
  stored: ReadonlyMap<string, Membership>;
  /** New cluster -> the events its join was compared with, so they are not searched twice. */
  compared: ReadonlyMap<string, readonly string[]>;
  lateFacts: Iterable<string>;
  notes: ReadStoryNotes;
  published: ReadonlyMap<string, Story>;
  rule: RelationRule;
  retrievalCandidates: number;
  baseSnapshotId: string | null;
  now: string;
}): Promise<RunRelations> {
  const { tree, run } = input;
  const current = new Map((await input.graph.readRelations()).map(edge => {
    const relation = readRelation(edge);
    return [relationKey(relation), { relation, edge }] as const;
  }));
  const held = [...current.values()].map(one => one.relation);
  const touched = listTouchedClusters(tree, input.stored, input.lateFacts);
  if (touched.length === 0) return { edges: [], changes: [], linked: [] };

  const earlier = listEarlierTellings(tree, input.published);
  const eventOf = (cluster: string) => tree.clusters.get(cluster)!.event_id;

  /** The mean of a cluster's contributions; a single cluster's is its event's. */
  const meaningOf = async (id: string): Promise<readonly number[] | null> => {
    const event = tree.events.get(eventOf(id))!;
    const found = event.cluster_ids.size > 1 ? (await run.meanOf(id))?.meaning
      : await run.holds(event.id) ? (await run.memoryOf(tree, event.id)).vectors.sum : undefined;
    return found === undefined || found.every(value => value === 0) ? null : found;
  };

  await run.loadEvents([...new Set(touched.map(eventOf))]);
  const candidates = new Map<string, string[]>();
  for (const id of touched) {
    const cluster = tree.clusters.get(id)!;
    let events = input.compared.get(id);
    const meaning = events === undefined && cluster.name ? await meaningOf(id) : null;
    if (meaning !== null) {
      events = await findCandidateEvents({
        vectors: input.vectors, tree, changed: run.changed, limit: input.retrievalCandidates,
        cluster: { centroid: meaning, text: cluster.name!, story_ids: [...cluster.story_ids] },
      });
    }
    // Its own event's clusters are candidates too: an event's later clusters often follow its earlier ones.
    candidates.set(id, [...new Set([cluster.event_id, ...events ?? []])]
      .flatMap(event => [...tree.events.get(event)?.cluster_ids ?? []]).filter(other => other !== id));
  }

  const wanted = new Set(touched);
  const touchedSet = new Set(touched);
  for (const ids of candidates.values()) for (const id of ids) wanted.add(id);
  for (const [cluster, others] of earlier) {
    for (const other of others) {
      if (touchedSet.has(cluster)) wanted.add(other);
      if (touchedSet.has(other)) wanted.add(cluster);
    }
  }
  for (const { source_id, target_id } of held) {
    if (touchedSet.has(source_id) || touchedSet.has(target_id)) wanted.add(source_id).add(target_id);
  }
  // Ends the tree does not hold, such as retired clusters, cannot be read.
  const readable = [...wanted].filter(id => tree.clusters.has(id)).sort();
  await run.loadEvents([...new Set(readable.map(eventOf))]);
  await run.loadClusters(readable.filter(id => tree.events.get(eventOf(id))!.cluster_ids.size > 1));
  const notes = await input.notes(readable.flatMap(id => [...tree.clusters.get(id)!.story_ids]));

  const clusters = new Map<string, LinkableCluster>();
  for (const id of readable) {
    const cluster = tree.clusters.get(id)!;
    const meaning = await meaningOf(id);
    if (meaning === null || !await run.holds(cluster.event_id)) continue;
    const stories = [...cluster.story_ids].map(story => tree.stories.get(story)!);
    clusters.set(id, {
      id,
      names: mergeNames(stories.flatMap(story => story.names)),
      meaning,
      event_meaning: (await run.memoryOf(tree, cluster.event_id)).vectors.sum,
      period: spanActionDays(stories.map(story => notes.get(story.id)!.facts), actionHappened),
      reported_at: Math.min(...stories.map(story => Date.parse(story.published_at))),
      earlier: earlier.get(id) ?? new Set(),
    });
  }

  const rarity = weighClusterNameRarity([...tree.stories.values()]);
  const { written, retired } = linkStoryClusters({
    clusters, touched, candidates, held, rarity, rule: input.rule,
  });

  const version = nameRelationRule(input.rule);
  const changes = createChangeLog({ baseSnapshotId: input.baseSnapshotId, decidedAt: input.now, ruleVersion: version });
  const toEdge = (relation: Relation, retiredAt: string | null): GraphEdgeInput => {
    const before = current.get(relationKey(relation))?.edge;
    return {
      kind: relation.kind, source_id: relation.source_id, target_id: relation.target_id,
      weight: relation.weight, weight_kind: "relation",
      // A retired edge keeps the weight it was written with.
      weight_version: retiredAt === null ? version : before!.weight_version!,
      evidence: relation.evidence, created_at: before?.created_at ?? input.now, retired_at: retiredAt,
    };
  };
  const linked = written.filter(relation => !current.has(relationKey(relation)));
  for (const relation of linked) {
    const { similarity, shared_names, basis } = relation.evidence;
    changes.record({
      op: relation.kind === "follows" ? "follow" : "relate", level: "story_cluster", subject_id: relation.source_id,
      to_ids: [relation.target_id], weight: relation.weight, evidence: { similarity, shared_names, basis },
      reason: relation.kind === "follows" ? "a supported order and shared names" : "shared names, order unknown",
    });
  }
  for (const relation of retired) {
    changes.record({
      op: "retract", level: "story_cluster", subject_id: relation.source_id, to_ids: [relation.target_id],
      reason: `the ${relation.kind} link no longer holds`,
    });
  }
  return {
    edges: [...retired.map(relation => toEdge(relation, input.now)), ...written.map(relation => toEdge(relation, null))],
    changes: changes.changes(),
    linked,
  };
}
