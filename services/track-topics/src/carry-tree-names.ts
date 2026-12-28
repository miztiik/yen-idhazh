/** Which names from the last saved map do the stored topics and events take? */
import type { PreviousTopicMap } from "./declare-topic-contracts";
import { storiesOfEvent, type TopicTree } from "./declare-topic-tree";
import type { ChangeLog } from "./record-graph-changes";

// The graph store holds no longer a name.
const MAX_NAME_CHARS = 1024;

/** A topic a merge or split renamed takes no saved words, so it is named again from what it holds now. */
export const forgetRenamedTopics = (
  previous: PreviousTopicMap | null, renamed: ReadonlySet<string>,
): PreviousTopicMap | null => previous === null || renamed.size === 0 ? previous : {
  ...previous,
  topics: previous.topics.map(topic => renamed.has(topic.topic_key)
    ? { ...topic, label_reason: "not_labelled", topic_sentences: [] } : topic),
};

/**
 * A topic takes the saved words of its own ID: the model may have named it after the last run stored it. An event
 * takes a digest headline once, then keeps it until it is renamed for losing too many of the stories it covered.
 */
export function carryTreeNames(input: { tree: TopicTree; previous: PreviousTopicMap | null; changes: ChangeLog }): void {
  const { tree, previous, changes } = input;
  for (const saved of previous?.topics ?? []) {
    const topic = tree.topics.get(saved.topic_key);
    if (topic === undefined || saved.label_reason === "not_labelled") continue;
    Object.assign(topic, { name: saved.label, summary: saved.summary, label_reason: saved.label_reason });
  }
  for (const { digest } of previous?.events ?? []) {
    if (digest === null || digest.headline.trim() === "") continue;
    const reports = digest.report_story_ids;
    const story = reports[0] === undefined ? undefined : tree.stories.get(reports[0]);
    if (story === undefined) continue;
    const event = tree.events.get(tree.clusters.get(story.cluster_id)!.event_id)!;
    const members = storiesOfEvent(tree, event.id).map(member => member.id);
    const held = new Set(members);
    if (event.digest_named || !reports.every(id => held.has(id))) continue;
    event.name = digest.headline.trim().slice(0, MAX_NAME_CHARS);
    event.named_after = members.sort();
    event.digest_named = true;
    changes.record({ op: "rename", level: "event", subject_id: event.id, reason: "its digest's headline names it" });
  }
}
