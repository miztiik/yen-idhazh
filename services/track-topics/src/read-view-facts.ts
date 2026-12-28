/** What does the console view and the lifecycle measures need from the grown tree? */
import type { GraphClient } from "./call-graph-api";
import type { VectorClient } from "./call-vector-api";
import { holdsName } from "./check-topic-name";
import { VIEW_FACTS_VERSION, ViewFactsSchema, type ViewFacts } from "./declare-view-facts";
import type { TreeSettings } from "./declare-tree-settings";
import { readTopicTree } from "./map-tree-records";
import { measureEventActivity } from "./measure-event-activity";
import { windowDates } from "./read-published-stories";
import { readEventFacts } from "./summarize-event-facts";

const VIEW_OPS = new Set(["merge", "split", "dormant"]);
const VIEW_LEVELS = new Set(["event", "topic"]);

export async function readViewFacts(input: {
  graph: Pick<GraphClient, "readKind" | "readChanges" | "readRelations">;
  /** The open store whose story rows hold the facts. */
  vectors: Pick<VectorClient, "read">;
  window: { from: string; to: string };
  now: Date;
  settings: TreeSettings;
  lifecycle: { recovered: number; retired: number };
}): Promise<ViewFacts> {
  const { graph, window, now, settings } = input;
  const tree = await readTopicTree(graph);
  const activity = measureEventActivity(tree, now.getTime(), settings);
  const since = `${windowDates(window.to, settings.view_days)[0]}T00:00:00.000Z`;
  const changes = (await graph.readChanges(since))
    .filter(change => VIEW_OPS.has(change.op) && VIEW_LEVELS.has(change.level));
  const relations = (await graph.readRelations()).map(edge => ({
    kind: edge.kind as ViewFacts["relations"][number]["kind"], source_id: edge.source_id, target_id: edge.target_id,
    weight: edge.weight, weight_version: edge.weight_version, created_at: edge.created_at,
  }));
  const events = [...tree.events.values()];
  const inState = (state: string) => events.filter(event => event.state === state).length;
  return ViewFactsSchema.parse({
    version: VIEW_FACTS_VERSION,
    window,
    read_at: now.toISOString(),
    topics: [...tree.topics.values()].map(topic => ({
      topic_id: topic.id, name: topic.name,
      named: topic.name !== null
        && holdsName({ label: topic.name, label_reason: topic.label_reason, keywords: topic.keywords }),
    })),
    events: events.map(event => ({
      event_id: event.id, topic_id: event.topic_id, also_topic_id: event.also_in ?? null, name: event.name,
      state: event.state, tau_days: activity.get(event.id)!.tau_days,
    })),
    clusters: [...tree.clusters.values()].map(cluster => ({
      cluster_id: cluster.id, event_id: cluster.event_id, name: cluster.name,
    })),
    stories: [...tree.stories.values()].map(story => ({
      story_id: story.id, cluster_id: story.cluster_id, url_key: story.url_key, day: story.day,
      created_at: story.created_at, published_at: story.published_at, contributes: story.contributes,
    })),
    relations,
    changes,
    event_facts: await readEventFacts(tree, input.vectors),
    lifecycle: {
      hot: events.length, emerging: inState("emerging"), active: inState("active"), fading: inState("fading"),
      recovered: input.lifecycle.recovered, retired: input.lifecycle.retired,
    },
  } satisfies ViewFacts);
}
