/** Which second topic, if any, does each named event also clearly belong to beside its primary one? */
import type { VectorClient } from "./call-vector-api";
import { findsUnsupportedWords, FUNCTION_WORDS, wordsIn } from "./check-generated-text";
import { holdsName, nameKey } from "./check-topic-name";
import { cosine } from "./compare-vectors";
import type { TopicTree, TreeEvent, TreeTopic } from "./declare-topic-tree";
import { EventRowSchema } from "./declare-tree-records";
import type { TreeSettings } from "./declare-tree-settings";

export type SecondTopicRule = Pick<TreeSettings, "second_topic_name_share">;

/** A topic that may be an event's second one: the words of its name, and the cut-off an event must reach. */
type Candidate = { id: string; key: string; words: readonly string[]; centroid: readonly number[]; cutoff: number };

/** Only a topic with a real name and events of its own qualifies. */
function listCandidates(tree: TopicTree): Candidate[] {
  const held = new Set([...tree.events.values()].map(event => event.topic_id));
  return [...tree.topics.values()].sort((a, b) => a.id.localeCompare(b.id)).flatMap(topic => {
    const { id, name, label_reason, keywords, centroid, assign_threshold: cutoff } = topic;
    if (!held.has(id) || name === null || !holdsName({ label: name, label_reason, keywords })) return [];
    const words = wordsIn(name).filter(word => !FUNCTION_WORDS.has(word.toLowerCase()));
    return words.length === 0 ? [] : [{ id, key: nameKey(name), words, centroid, cutoff }];
  });
}

/** Each of the event's headlines, its own and its story clusters', as a check for a word it does not use. */
const readHeadlines = (tree: TopicTree, event: TreeEvent) =>
  [event.name, ...[...event.cluster_ids].map(id => tree.clusters.get(id)!.name)]
    // The forms the name check accepts, so a plural or an acronym reads as it does there.
    .flatMap(headline => headline === null ? [] : [findsUnsupportedWords([[headline]], 1)]);

/** The closest other topic the event reaches whose name one of those headlines says. */
function pickSecondTopic(
  vector: readonly number[], primary: TreeTopic, headlines: ReturnType<typeof readHeadlines>,
  candidates: readonly Candidate[], share: number,
): string | undefined {
  const primaryKey = primary.name === null ? null : nameKey(primary.name);
  let best: { id: string; similarity: number } | undefined;
  for (const { id, key, words, centroid, cutoff } of candidates) {
    // Two topics can hold one name for a while, and "also in" its own topic's name would say nothing.
    if (id === primary.id || key === primaryKey) continue;
    const similarity = cosine(vector, centroid);
    if (similarity < cutoff || (best !== undefined && similarity <= best.similarity)) continue;
    if (headlines.some(lacks => words.filter(word => !lacks(word)).length >= share * words.length)) {
      best = { id, similarity };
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
  const candidates = listCandidates(tree);
  for (const event of events) {
    const primary = event.topic_id === null ? undefined : tree.topics.get(event.topic_id);
    const vector = known?.get(event.id) ?? read.get(event.id);
    const second = primary === undefined || vector === undefined ? undefined
      : pickSecondTopic(vector, primary, readHeadlines(tree, event), candidates, rule.second_topic_name_share);
    if (second === undefined) delete event.also_in;
    else event.also_in = second;
  }
}
