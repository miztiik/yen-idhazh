/** Which event vectors and cluster means does a topic run load, change and write back? */
import type { VectorClient } from "./call-vector-api";
import type { TopicTree } from "./declare-topic-tree";
import { ClusterRowSchema, EventRowSchema, type ClusterRow } from "./declare-tree-records";
import { signatureOf, startEventMemory, type EventMemory, type EventVectors } from "./keep-event-vectors";

export type ClusterMean = { meaning: number[]; first_seen_at: string };

export type RunVectors = ReturnType<typeof holdRunVectors>;

export function holdRunVectors(vectors: Pick<VectorClient, "read" | "upsert" | "remove">) {
  const events = new Map<string, EventVectors>();
  const changed = new Map<string, EventVectors>();
  const removedEvents = new Set<string>();
  const clusters = new Map<string, ClusterMean>();
  const changedClusters = new Set<string>();
  const removedClusters = new Set<string>();

  async function loadEvents(ids: readonly string[]): Promise<void> {
    const missing = ids.filter(id => !events.has(id));
    if (missing.length === 0) return;
    for (const row of await vectors.read("events", missing)) {
      const { event_id, signature: _signature, ...held } = EventRowSchema.parse(row);
      events.set(event_id, held);
    }
  }

  async function loadClusters(ids: readonly string[]): Promise<void> {
    const missing = ids.filter(id => !clusters.has(id));
    if (missing.length === 0) return;
    for (const row of await vectors.read("clusters", missing)) {
      const { story_cluster_id, meaning, first_seen_at } = ClusterRowSchema.parse(row);
      clusters.set(story_cluster_id, { meaning, first_seen_at });
    }
  }

  return {
    changed,
    removedEvents,
    loadEvents,
    loadClusters,
    /** Whether the event has a row, stored or written this run. */
    async holds(id: string): Promise<boolean> {
      await loadEvents([id]);
      return events.has(id);
    },
    /** `founder` starts an event that has no row, which only a rebuild that read no text can leave behind. */
    async memoryOf(tree: TopicTree, id: string, founder?: readonly number[]): Promise<EventMemory> {
      await loadEvents([id]);
      const held = events.get(id);
      const event = tree.events.get(id)!;
      if (held === undefined) {
        if (founder === undefined) throw new Error(`The vector store holds no row for event ${id}`);
        return startEventMemory(founder);
      }
      return { vectors: held, recent: event.recent, names: event.names };
    },
    setEvent(tree: TopicTree, id: string, memory: EventMemory): void {
      const event = tree.events.get(id)!;
      event.recent = memory.recent;
      event.names = memory.names;
      events.set(id, memory.vectors);
      changed.set(id, memory.vectors);
      removedEvents.delete(id);
    },
    removeEvent(id: string): void {
      events.delete(id);
      changed.delete(id);
      removedEvents.add(id);
    },
    async meanOf(id: string): Promise<ClusterMean | undefined> {
      await loadClusters([id]);
      return clusters.get(id);
    },
    setCluster(id: string, mean: ClusterMean): void {
      clusters.set(id, mean);
      changedClusters.add(id);
      removedClusters.delete(id);
    },
    removeCluster(id: string): void {
      clusters.delete(id);
      changedClusters.delete(id);
      removedClusters.add(id);
    },
    /** The rows to write and delete: events that changed, and story clusters of events holding two or more. */
    async write(tree: TopicTree): Promise<void> {
      const clusterRows: ClusterRow[] = [];
      const single = new Set(removedClusters);
      for (const id of changedClusters) {
        const cluster = tree.clusters.get(id);
        const mean = clusters.get(id)!;
        if (cluster === undefined) continue;
        if (tree.events.get(cluster.event_id)!.cluster_ids.size < 2) single.add(id);
        else clusterRows.push({ story_cluster_id: id, event_id: cluster.event_id, ...mean });
      }
      const eventRows = [...changed].map(([id, held]) => {
        const event = tree.events.get(id)!;
        return { event_id: id, ...held, signature: signatureOf(event.name, event.names) };
      });
      if (removedEvents.size > 0) await vectors.remove("events", [...removedEvents]);
      if (single.size > 0) await vectors.remove("clusters", [...single]);
      for (const [table, key, rows] of [["events", "event_id", eventRows], ["clusters", "story_cluster_id", clusterRows]] as const) {
        const refused = await vectors.upsert(table, key, rows);
        if (refused.length > 0) throw new Error(`store-vectors refused ${refused.length} ${table} rows`);
      }
    },
  };
}
