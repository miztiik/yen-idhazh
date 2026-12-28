/** Which second topic, if any, does each named event also clearly belong to beside its primary one? */
import { assignThreshold } from "./assign-story-topics";
import type { VectorClient } from "./call-vector-api";
import { holdsName, nameKey } from "./check-topic-name";
import { cosine } from "./compare-vectors";
import type { TopicTree, TreeTopic } from "./declare-topic-tree";
import { EventRowSchema } from "./declare-tree-records";
import type { TreeSettings } from "./declare-tree-settings";

export type SecondTopicRule = Pick<TreeSettings, "second_topic_percentile" | "second_topic_margin">;

/** A topic that may be an event's second one, and the similarity an event must reach for it. */
type Candidate = { id: string; key: string; centroid: readonly number[]; bar: number };

/**
 * Only a topic with a real name and events of its own qualifies. Its bar is the configured percentile of those events'
 * similarity to it, and never below its cut-off.
 */
function listCandidates(tree: TopicTree, percentile: number): Candidate[] {
  const own = new Map<string, number[]>();
  for (const { topic_id, topic_weight } of tree.events.values()) {
    if (topic_id === null || topic_weight === null) continue;
    const weights = own.get(topic_id) ?? [];
    own.set(topic_id, weights);
    weights.push(topic_weight.value);
  }
  return [...tree.topics.values()].sort((a, b) => a.id.localeCompare(b.id)).flatMap(topic => {
    const { id, name, label_reason, keywords, centroid, assign_threshold } = topic;
    const weights = own.get(id);
    return weights === undefined || name === null || !holdsName({ label: name, label_reason, keywords }) ? []
      : [{ id, key: nameKey(name), centroid, bar: assignThreshold(weights, percentile, assign_threshold) }];
  });
}

/** The closest other topic the event reaches that is no more than `margin` further off than its primary one. */
function pickSecondTopic(
  vector: readonly number[], primary: TreeTopic, candidates: readonly Candidate[], margin: number,
): string | undefined {
  const near = cosine(vector, primary.centroid) - margin;
  const primaryKey = primary.name === null ? null : nameKey(primary.name);
  let best: { id: string; similarity: number } | undefined;
  for (const candidate of candidates) {
    // Two topics can hold one name for a while, and "also in" its own topic's name would say nothing.
    if (candidate.id === primary.id || candidate.key === primaryKey) continue;
    const similarity = cosine(vector, candidate.centroid);
    if (similarity >= candidate.bar && similarity >= near && (best === undefined || similarity > best.similarity)) {
      best = { id: candidate.id, similarity };
    }
  }
  return best?.id;
}

/** Sets or clears the second topic of each named event the tree holds; an event in no topic has none. */
export async function markSecondTopics(input: {
  tree: TopicTree;
  eventIds: Iterable<string>;
  vectors: Pick<VectorClient, "read">;
  rule: SecondTopicRule;
  /** Topic vectors already read; the events table gives the rest. */
  known?: ReadonlyMap<string, readonly number[]>;
}): Promise<void> {
  const { tree, rule, known } = input;
  const events = [...new Set(input.eventIds)].flatMap(id => tree.events.get(id) ?? []);
  const unread = events.filter(event => event.topic_id !== null && !known?.has(event.id)).map(event => event.id).sort();
  const read = new Map((await input.vectors.read("events", unread)).map(row => {
    const { event_id, topic } = EventRowSchema.parse(row);
    return [event_id, topic];
  }));
  const candidates = listCandidates(tree, rule.second_topic_percentile);
  for (const event of events) {
    const primary = event.topic_id === null ? undefined : tree.topics.get(event.topic_id);
    const vector = known?.get(event.id) ?? read.get(event.id);
    const second = primary === undefined || vector === undefined ? undefined
      : pickSecondTopic(vector, primary, candidates, rule.second_topic_margin);
    if (second === undefined) delete event.also_in;
    else event.also_in = second;
  }
}
