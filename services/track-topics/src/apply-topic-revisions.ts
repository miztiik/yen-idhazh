/** How does an agreed topic split or merge move events, and which centre and name does each topic then hold? */
import type { GraphAlias } from "@idhazh/store-graph/contracts";
import { idOfNewTopic } from "./allocate-tree-ids";
import { assignThreshold } from "./assign-story-topics";
import { cosine, meanVector } from "./compare-vectors";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { TopicTree, TreeEvent } from "./declare-topic-tree";
import { weighTopicNames, type NameCounts } from "./find-duplicate-topics";
import { keepsName } from "./keep-node-name";
import { distinctKeywords, keywordTitle } from "./label-story-topic";
import { lastFullFit } from "./read-fit-history";
import type { ChangeLog } from "./record-graph-changes";

export type TopicMoves = {
  tree: TopicTree;
  /** Event ID -> the mean of its contributions' topic vectors. */
  vectorOf: ReadonlyMap<string, readonly number[]>;
  changes: ChangeLog;
  settings: Pick<TrackTopicsSettings, "topics" | "cadence">;
  baseSnapshotId: string | null;
  day: string;
  now: string;
  /** The rule that placed moved events, which their weights name. */
  ruleVersion: string;
};

export type TopicSplit = { topic_id: string; anchor_id: string; event_ids: string[] };

const eventsOf = (tree: TopicTree, topicId: string) =>
  [...tree.events.values()].filter(event => event.topic_id === topicId).sort((a, b) => a.id.localeCompare(b.id));

/** How many of a topic's reports use each name. */
export function countTopicNames(events: readonly TreeEvent[]): NameCounts {
  const counts = new Map<string, number>();
  for (const event of events) for (const [name, times] of event.names) counts.set(name, (counts.get(name) ?? 0) + times);
  return [...counts].sort(([a], [b]) => a.localeCompare(b));
}

/** Most events first, then the earliest event, then the ID. */
function orderByHeir(tree: TopicTree, ids: readonly string[]): string[] {
  const held = new Map(ids.map(id => {
    const events = eventsOf(tree, id);
    return [id, { size: events.length, first: events.map(event => event.created_at).sort()[0] ?? "" }] as const;
  }));
  return [...ids].sort((a, b) => held.get(b)!.size - held.get(a)!.size
    || held.get(a)!.first.localeCompare(held.get(b)!.first) || a.localeCompare(b));
}

/** Splits leaving events into a new topic founded by their earliest event. */
export function splitTopic(moves: TopicMoves, split: TopicSplit, evidence: Record<string, number>): string {
  const { tree, changes } = moves;
  const id = idOfNewTopic(split.anchor_id, moves.baseSnapshotId);
  const source = tree.topics.get(split.topic_id)!;
  tree.topics.set(id, {
    id, name: null, created_at: moves.now, centroid: source.centroid, assign_threshold: source.assign_threshold,
    first_seen: moves.day, keywords: [], summary: null, label_reason: "not_labelled", named_after: [], runs_seen: 0,
    fitted_on: lastFullFit(tree) ?? moves.day,
  });
  for (const eventId of split.event_ids) tree.events.get(eventId)!.topic_id = id;
  changes.record({
    op: "split", level: "topic", subject_id: split.topic_id, from_ids: [split.topic_id], to_ids: [id],
    evidence: { events: split.event_ids.length, ...evidence },
    reason: "the judge missed its odd one out and its events form sub-groups",
  });
  return id;
}

/** Every other topic's events move to the heir, and each leaves an alias. */
export function mergeTopics(
  moves: TopicMoves, ids: readonly string[], evidence: Record<string, number>,
): { heir: string; aliases: GraphAlias[] } {
  const { tree, changes, now } = moves;
  const [heir, ...absorbed] = orderByHeir(tree, ids);
  const aliases: GraphAlias[] = [];
  for (const id of absorbed) {
    for (const event of eventsOf(tree, id)) event.topic_id = heir!;
    tree.topics.delete(id);
    aliases.push({ old_id: id, new_id: heir!, created_at: now });
    changes.record({
      op: "merge", level: "topic", subject_id: heir!, from_ids: [id], to_ids: [heir!], evidence,
      reason: "each was the other's nearest topic and they shared their heaviest names",
    });
  }
  return { heir: heir!, aliases };
}

/**
 * Recomputes the centre and cut-off of each changed topic, re-weighs its moved events, and names it again from its
 * heaviest names when it is new or keeps too few of the events it was named for. Answers the renamed topic IDs.
 */
export function settleTopics(moves: TopicMoves, changed: ReadonlySet<string>, created: ReadonlySet<string>): string[] {
  const { tree, vectorOf, changes, settings, ruleVersion } = moves;
  const ids = [...tree.topics.keys()].sort();
  const words = weighTopicNames(
    ids.map(id => countTopicNames(eventsOf(tree, id))), settings.topics.keywords.top_n, settings.topics.ctfidf);
  const renamed: string[] = [];
  for (const id of [...changed].filter(held => tree.topics.has(held)).sort()) {
    const topic = tree.topics.get(id)!;
    const events = eventsOf(tree, id);
    const vectors = events.flatMap(event => vectorOf.get(event.id) === undefined ? [] : [vectorOf.get(event.id)!]);
    if (vectors.length > 0) {
      topic.centroid = meanVector(vectors);
      topic.assign_threshold = assignThreshold(vectors.map(vector => cosine(vector, topic.centroid)),
        settings.topics.assign_percentile, settings.topics.assign_floor);
    }
    for (const event of events) {
      const vector = vectorOf.get(event.id);
      if (vector !== undefined) event.topic_weight = { value: cosine(vector, topic.centroid), version: ruleVersion };
      event.weighed = true;
    }
    const held = new Set(events.map(event => event.id));
    // A named event that left the hot tree stayed with its topic as a stub, so it still counts.
    const gone = topic.named_after.filter(event => !tree.events.has(event));
    const isNew = created.has(id);
    if (!isNew && keepsName(topic.named_after, new Set([...held, ...gone]), settings.cadence.label_reuse_overlap)) continue;
    const keywords = distinctKeywords(words[ids.indexOf(id)]!);
    Object.assign(topic, {
      keywords, name: keywordTitle(keywords.map(keyword => keyword.term)), summary: null, label_reason: "not_labelled",
      named_after: [...held].sort(),
    });
    if (isNew) continue;
    renamed.push(id);
    changes.record({ op: "rename", level: "topic", subject_id: id, reason: "it kept too few of its named events" });
  }
  return renamed;
}
