/** Which saved topic does each window event without one join, by the topic centres of the last fit? */
import { assignEventTopics } from "./assign-event-topics";
import { EventRowSchema } from "./declare-tree-records";
import { readTopicTree } from "./map-tree-records";
import type { StoreClients } from "./open-store-clients";
import { createChangeLog } from "./record-graph-changes";
import { captureStoredTree, writeTopicTree } from "./write-topic-tree";

/** Reads and writes the stores the link stage left open. */
export async function placeStoredEvents(input: {
  clients: StoreClients;
  window: { from: string; to: string };
  recipeChanged: boolean;
  ruleVersion: string;
  baseSnapshotId: string | null;
  now: string;
}): Promise<{ placed: number; unplaced: number }> {
  const { clients: { graph, vectors }, ruleVersion, now } = input;
  const tree = await readTopicTree(graph);
  const stored = captureStoredTree(tree);
  const since = `${input.window.from}T00:00:00.000Z`;
  const waiting = [...tree.events.values()].filter(event => event.topic_id === null && event.last_report_at >= since);
  // Saved centres come from the old recipe until the next fit.
  if (input.recipeChanged || tree.topics.size === 0) return { placed: 0, unplaced: waiting.length };
  const rows = (await vectors.read("events", waiting.map(event => event.id).sort()))
    .map(row => EventRowSchema.parse(row));
  const placements = assignEventTopics(rows, [...tree.topics.values()]);
  const changes = createChangeLog({ baseSnapshotId: input.baseSnapshotId, decidedAt: now, ruleVersion });
  for (const { event_id, topic_id, similarity } of placements) {
    const event = tree.events.get(event_id)!;
    event.topic_id = topic_id;
    event.topic_weight = { value: similarity, version: ruleVersion };
    changes.record({
      op: "join", level: "event", subject_id: event_id, to_ids: [topic_id], weight: similarity,
      reason: "above the topic's cut-off",
    });
  }
  await writeTopicTree({ graph, stored, tree, aliases: [], changes: changes.changes(), now });
  return { placed: placements.length, unplaced: waiting.length - placements.length };
}
