/** Which saved topic does a new story's vector belong to, and where is each topic's cut-off? */
import { cosine } from "./compare-vectors";
import type { Topic } from "./declare-topic-contracts";

/** The share of a topic's own members allowed below its cut-off, never cutting under `floor`. */
export function assignThreshold(memberSimilarities: readonly number[], percentile: number, floor: number): number {
  if (memberSimilarities.length === 0) return floor;
  const sorted = [...memberSimilarities].sort((a, b) => a - b);
  const at = sorted[Math.floor((percentile / 100) * (sorted.length - 1))]!;
  return Math.min(1, Math.max(floor, at));
}

export function assignTopic(
  vector: readonly number[],
  topics: readonly Pick<Topic, "topic_id" | "centroid" | "assign_threshold">[],
): { topic_id: number; similarity: number } {
  let best = { topic_id: -1, similarity: -1 };
  for (const topic of topics) {
    const similarity = cosine(vector, topic.centroid);
    if (similarity >= topic.assign_threshold && similarity > best.similarity) {
      best = { topic_id: topic.topic_id, similarity };
    }
  }
  return best;
}
