/** Which graph nodes and member edges hold the tree, and how is the tree read back from them? */
import type { GraphEdge, GraphNode, NodeKind } from "@idhazh/store-graph/contracts";
import type { GraphClient } from "./call-graph-api";
import { emptyTree, type TopicTree, type TreeEvent, type Weight } from "./declare-topic-tree";
import { ClusterPropsSchema, EventPropsSchema, StoryPropsSchema, TopicPropsSchema } from "./declare-tree-records";

export type Membership = { target_id: string; weight: Weight | null };

export const weightOf = (edge: GraphEdge | undefined): Weight | null =>
  edge === undefined || edge.weight === null ? null : {
    value: edge.weight, version: edge.weight_version!,
    ...edge.weight_kind === "join_probability" ? { kind: "join_probability" as const } : {},
  };

const node = (
  id: string, kind: NodeKind, name: string | null, props: GraphNode["props"], created_at: string,
  last_report_at: string | null, state: GraphNode["state"] = null,
): GraphNode => ({
  id, kind, name, props, state, created_at, last_report_at, retired_at: null, cold_month: null,
});

export function encodeEventNode(event: TreeEvent): GraphNode {
  const {
    founder_story_id, founder_cluster_id, founder_day, recent, names, named_after, digest_named, weighed, also_in,
  } = event;
  return node(event.id, "event", event.name, {
    founder_story_id, founder_cluster_id, ...(founder_day === undefined ? {} : { founder_day }), recent, names,
    named_after, digest_named, weighed, ...(also_in === undefined ? {} : { also_in }),
  }, event.created_at, event.last_report_at, event.state);
}

/** An event node and its parent edge as the tree holds them, its members not yet placed under it. */
export function decodeEventNode(row: GraphNode, edge: GraphEdge | undefined): TreeEvent {
  return {
    id: row.id, name: row.name, state: row.state, created_at: row.created_at,
    last_report_at: row.last_report_at ?? row.created_at, topic_id: edge?.target_id ?? null,
    topic_weight: weightOf(edge), ...EventPropsSchema.parse(row.props), cluster_ids: new Set(),
  };
}

export function encodeTreeNodes(tree: TopicTree): Map<string, GraphNode> {
  const nodes: GraphNode[] = [];
  for (const story of tree.stories.values()) {
    const { day, url_key, text_sha, contributes, names } = story;
    nodes.push(node(story.id, "story", null, { day, url_key, text_sha, contributes, names },
      story.created_at, story.published_at));
  }
  for (const cluster of tree.clusters.values()) {
    nodes.push(node(cluster.id, "story_cluster", cluster.name, { contributions: cluster.contributions },
      cluster.created_at, cluster.last_report_at));
  }
  for (const event of tree.events.values()) nodes.push(encodeEventNode(event));
  for (const { id, name, created_at, ...props } of tree.topics.values()) {
    nodes.push(node(id, "topic", name, props, created_at, null));
  }
  return new Map(nodes.map(row => [row.id, row]));
}

/** Member ID -> the parent it belongs to. */
export function encodeTreeMemberships(tree: TopicTree): Map<string, Membership> {
  const memberships = new Map<string, Membership>();
  for (const story of tree.stories.values()) memberships.set(story.id, { target_id: story.cluster_id, weight: null });
  for (const cluster of tree.clusters.values()) {
    memberships.set(cluster.id, { target_id: cluster.event_id, weight: cluster.weight });
  }
  for (const event of tree.events.values()) {
    if (event.topic_id !== null) memberships.set(event.id, { target_id: event.topic_id, weight: event.topic_weight });
  }
  return memberships;
}

export async function readTopicTree(graph: Pick<GraphClient, "readKind">): Promise<TopicTree> {
  const [topics, events, clusters, stories] = [
    await graph.readKind("topic"), await graph.readKind("event"),
    await graph.readKind("story_cluster"), await graph.readKind("story"),
  ];
  const parents = new Map<string, GraphEdge>(
    [...events.edges, ...clusters.edges, ...stories.edges].map(edge => [edge.source_id, edge]));
  const parentOf = (id: string) => {
    const edge = parents.get(id);
    if (edge === undefined) throw new Error(`The stored tree holds ${id} without a parent`);
    return edge;
  };
  const tree = emptyTree();
  for (const row of topics.nodes) {
    tree.topics.set(row.id, { id: row.id, name: row.name, created_at: row.created_at, ...TopicPropsSchema.parse(row.props) });
  }
  for (const row of events.nodes) tree.events.set(row.id, decodeEventNode(row, parents.get(row.id)));
  for (const row of clusters.nodes) {
    const edge = parentOf(row.id);
    const cluster = {
      id: row.id, name: row.name, event_id: edge.target_id, created_at: row.created_at,
      last_report_at: row.last_report_at ?? row.created_at, weight: weightOf(edge),
      ...ClusterPropsSchema.parse(row.props), story_ids: new Set<string>(),
    };
    tree.clusters.set(row.id, cluster);
    tree.events.get(cluster.event_id)!.cluster_ids.add(row.id);
  }
  for (const row of stories.nodes) {
    const props = StoryPropsSchema.parse(row.props);
    const story = {
      id: row.id, cluster_id: parentOf(row.id).target_id, created_at: row.created_at,
      published_at: row.last_report_at ?? row.created_at, ...props,
    };
    tree.stories.set(row.id, story);
    tree.clusters.get(story.cluster_id)!.story_ids.add(row.id);
  }
  return tree;
}
