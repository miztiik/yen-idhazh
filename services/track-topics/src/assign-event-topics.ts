/** Which saved topic does each event without one belong to, by its topic vector and each topic's cut-off? */
import { assignTopic } from "./assign-story-topics";

export type SavedTopic = { id: string; centroid: readonly number[]; assign_threshold: number };
export type TopicPlacement = { event_id: string; topic_id: string; similarity: number };

/** An event under every cut-off stays unplaced until the next fit. */
export function assignEventTopics(
  events: readonly { event_id: string; topic: readonly number[] }[], topics: readonly SavedTopic[],
): TopicPlacement[] {
  const ordered = [...topics].sort((a, b) => a.id.localeCompare(b.id));
  const numbered = ordered.map((topic, index) => ({
    topic_id: index, centroid: [...topic.centroid], assign_threshold: topic.assign_threshold,
  }));
  return events.flatMap(event => {
    const best = assignTopic(event.topic, numbered);
    return best.topic_id < 0 ? []
      : [{ event_id: event.event_id, topic_id: ordered[best.topic_id]!.id, similarity: best.similarity }];
  });
}
