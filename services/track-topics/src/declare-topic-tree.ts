/** What does a topic run hold of the tree in memory, and how do members move within it? */
import type { z } from "zod";
import type { RecentContribution, TopicPropsSchema } from "./declare-tree-records";

/** A join score, its kind (a cosine unless the scorer gave a probability) and the rule that produced it. */
export type Weight = { value: number; version: string; kind?: "join_probability" };

export type TreeStory = {
  id: string;
  cluster_id: string;
  /** When the story was observed: the service's first acceptance, else its publication. */
  created_at: string;
  published_at: string;
  day: string;
  url_key: string;
  text_sha: string;
  contributes: boolean;
  names: string[][];
};

export type TreeCluster = {
  id: string;
  event_id: string;
  name: string | null;
  created_at: string;
  last_report_at: string;
  contributions: number;
  /** How well it joined its event; null for the founding cluster. */
  weight: Weight | null;
  story_ids: Set<string>;
};

export type TreeEvent = {
  id: string;
  topic_id: string | null;
  topic_weight: Weight | null;
  /** A second topic the event also clearly belongs to; navigation and tree rules read only `topic_id`. */
  also_in?: string | undefined;
  name: string | null;
  created_at: string;
  last_report_at: string;
  state: "emerging" | "active" | "fading" | "dormant" | null;
  founder_story_id: string;
  founder_cluster_id: string;
  founder_day?: string | undefined;
  recent: RecentContribution[];
  names: [string, number][];
  named_after: string[];
  digest_named: boolean;
  weighed: boolean;
  cluster_ids: Set<string>;
};

export type TreeTopic = { id: string; name: string | null; created_at: string } & z.infer<typeof TopicPropsSchema>;

export type TopicTree = {
  stories: Map<string, TreeStory>;
  clusters: Map<string, TreeCluster>;
  events: Map<string, TreeEvent>;
  topics: Map<string, TreeTopic>;
};

export const emptyTree = (): TopicTree => ({
  stories: new Map(), clusters: new Map(), events: new Map(), topics: new Map(),
});

export function addCluster(tree: TopicTree, cluster: Omit<TreeCluster, "story_ids">): TreeCluster {
  const added = { ...cluster, story_ids: new Set<string>() };
  tree.clusters.set(added.id, added);
  tree.events.get(added.event_id)!.cluster_ids.add(added.id);
  return added;
}

/** Puts a story, new or moved, into a cluster the tree already holds. */
export function placeStory(tree: TopicTree, story: TreeStory): void {
  const before = tree.stories.get(story.id);
  if (before !== undefined) tree.clusters.get(before.cluster_id)?.story_ids.delete(story.id);
  tree.stories.set(story.id, story);
  const cluster = tree.clusters.get(story.cluster_id)!;
  cluster.story_ids.add(story.id);
  if (story.published_at > cluster.last_report_at) cluster.last_report_at = story.published_at;
  const event = tree.events.get(cluster.event_id)!;
  if (story.published_at > event.last_report_at) event.last_report_at = story.published_at;
}

export function removeCluster(tree: TopicTree, clusterId: string): void {
  const cluster = tree.clusters.get(clusterId)!;
  tree.events.get(cluster.event_id)?.cluster_ids.delete(clusterId);
  tree.clusters.delete(clusterId);
}

/** Oldest observed first. */
export function storiesOfEvent(tree: TopicTree, eventId: string): TreeStory[] {
  return [...tree.events.get(eventId)!.cluster_ids]
    .flatMap(id => [...tree.clusters.get(id)!.story_ids])
    .map(id => tree.stories.get(id)!)
    .sort(byObservation);
}

export const byObservation = (a: Pick<TreeStory, "created_at" | "id">, b: Pick<TreeStory, "created_at" | "id">) =>
  a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);
