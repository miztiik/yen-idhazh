/** Which events, story clusters and stories of one window does the tree hold, and which sits at each centre? */
import type { VectorClient } from "./call-vector-api";
import { orderByCentrality } from "./compare-vectors";
import type { Story } from "./declare-topic-contracts";
import type { TopicTree, TreeEvent } from "./declare-topic-tree";
import { EventRowSchema, StoryRowSchema } from "./declare-tree-records";

export type WindowEvent = {
  event: TreeEvent;
  /** The cluster holding the central story first; each cluster's central story first. */
  clusters: { id: string; stories: Story[] }[];
  /** Every window story of the event, the central one first. */
  stories: Story[];
  /** The stored mean of its contributions' topic vectors. */
  topic: number[];
};

const sources = (event: WindowEvent) => new Set(event.stories.map(story => story.source_id)).size;

/** Widest covered first. An event without stored vectors is left out. */
export async function viewWindowTree(input: {
  tree: TopicTree;
  stories: ReadonlyMap<string, Story>;
  vectors: Pick<VectorClient, "read">;
}): Promise<WindowEvent[]> {
  const { tree, stories, vectors } = input;
  const held = [...stories.keys()].filter(id => tree.stories.has(id)).sort();
  const meanings = new Map((await vectors.read("stories", held)).map(row => {
    const { story_id, meaning } = StoryRowSchema.parse(row);
    return [story_id, meaning];
  }));
  const members = new Map<string, Map<string, Story[]>>();
  for (const id of held) {
    const { id: cluster, event_id } = tree.clusters.get(tree.stories.get(id)!.cluster_id)!;
    const clusters = members.get(event_id) ?? new Map<string, Story[]>();
    clusters.set(cluster, [...clusters.get(cluster) ?? [], stories.get(id)!]);
    members.set(event_id, clusters);
  }
  const topics = new Map((await vectors.read("events", [...members.keys()].sort())).map(row => {
    const { event_id, topic } = EventRowSchema.parse(row);
    return [event_id, topic];
  }));
  const meaningOf = (story: Story) => meanings.get(story.story_id) ?? null;
  return [...members].flatMap(([eventId, byCluster]): WindowEvent[] => {
    const topic = topics.get(eventId);
    if (topic === undefined) return [];
    const central = orderByCentrality([...byCluster.values()].flat(), meaningOf)[0]!;
    const clusters = [...byCluster]
      .map(([id, group]) => ({ id, stories: orderByCentrality(group, meaningOf) }))
      .sort((a, b) => Number(b.stories.includes(central)) - Number(a.stories.includes(central))
        || a.id.localeCompare(b.id));
    const rest = clusters.flatMap(cluster => cluster.stories).filter(story => story !== central);
    return [{ event: tree.events.get(eventId)!, clusters, stories: [central, ...rest], topic }];
  }).sort((a, b) => sources(b) - sources(a) || b.stories.length - a.stories.length
    || a.event.id.localeCompare(b.event.id));
}
