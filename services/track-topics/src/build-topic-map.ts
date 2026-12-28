/** What topic map does one window of the stored tree give, its topics fitted again when due? */
import { carryEventDigests } from "./carry-event-digests";
import { carryTreeNames } from "./carry-tree-names";
import { cosine } from "./compare-vectors";
import {
  TopicMapSchema, TRACK_TOPICS_VERSION,
  type BuildTopicMapRequest, type FitReason, type PreviousTopicMap, type Recipe, type StageTime, type Story,
  type StoryEvent, type StoryGroup, type Topic, type TopicMap,
} from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { TreeTopic } from "./declare-topic-tree";
import { isUnweighed, lastFullFit } from "./read-fit-history";
import { fitTreeTopics, type TreeTopicFit } from "./fit-tree-topics";
import { keywordTitle } from "./label-story-topic";
import { readTopicTree } from "./map-tree-records";
import { markSecondTopics } from "./mark-second-topics";
import { measureEventActivity } from "./measure-event-activity";
import { assessTopicQuality, countSimilarPairs, measureTopicQuality, type MeasureTargets } from "./measure-topic-quality";
import { nameTopicRule } from "./name-topic-rule";
import type { StoreClients } from "./open-store-clients";
import { planTreeFit } from "./plan-topic-run";
import { createChangeLog } from "./record-graph-changes";
import { viewWindowTree, type WindowEvent } from "./view-window-tree";
import { captureStoredTree, writeTopicTree } from "./write-topic-tree";

const CENTRAL_STORIES = 5;

export type TopicMapInput = {
  window: { from: string; to: string };
  stories: readonly Story[];
  mode: BuildTopicMapRequest["mode"];
  previous: PreviousTopicMap | null;
  /** The link stage embedded the tree with a new recipe, so saved topic centres mean nothing now. */
  recipeChanged: boolean;
  baseSnapshotId: string | null;
  recipe: Recipe;
  settings: TrackTopicsSettings;
  targets: MeasureTargets;
  clients: StoreClients;
  embed: (texts: string[]) => Promise<number[][]>;
  signal: AbortSignal;
  now: string;
  onStage?: (stage: StageTime) => void;
};

function mapStoryEvent(event: WindowEvent, topicIndex: number): StoryEvent {
  const times = event.stories.flatMap(story => story.published_at === null ? [] : [story.published_at]).sort();
  return {
    event_id: event.event.id,
    topic_id: topicIndex,
    group_ids: event.clusters.map(cluster => cluster.id),
    central_group_id: event.clusters[0]!.id,
    story_ids: event.stories.map(story => story.story_id),
    source_count: new Set(event.stories.map(story => story.source_id)).size,
    first_published_at: times[0] ?? null,
    last_published_at: times.at(-1) ?? null,
    digest: null,
    explanation: null,
  };
}

function mapStoryClusters(events: readonly WindowEvent[], indexOf: (event: WindowEvent) => number): StoryGroup[] {
  return events.flatMap(event => event.clusters.map(cluster => ({
    group_id: cluster.id,
    story_ids: cluster.stories.map(story => story.story_id),
    central_story_id: cluster.stories[0]!.story_id,
    topic_id: indexOf(event),
    probability: Math.max(0, Math.min(1, event.event.topic_weight?.value ?? 0)),
  })));
}

function mapTopic(
  index: number, node: TreeTopic, members: readonly WindowEvent[], sentences: Topic["topic_sentences"],
): Topic {
  const stories = members.flatMap(event => event.stories);
  return {
    topic_id: index,
    topic_key: node.id,
    first_seen: node.first_seen,
    label: node.name ?? keywordTitle(node.keywords.map(keyword => keyword.term)),
    summary: node.summary,
    label_reason: node.label_reason,
    label_check: "not_checked",
    label_faithfulness: null,
    keywords: node.keywords,
    topic_sentences: sentences,
    story_count: stories.length,
    source_count: new Set(stories.map(story => story.source_id)).size,
    central_story_ids: [...members].sort((a, b) => cosine(b.topic, node.centroid) - cosine(a.topic, node.centroid))
      .slice(0, CENTRAL_STORIES).map(event => event.stories[0]!.story_id),
    centroid: node.centroid,
    assign_threshold: node.assign_threshold,
  };
}

/** Writes the fitted topics and carried names into the graph the link stage left open. */
export async function buildTopicMap(input: TopicMapInput): Promise<TopicMap> {
  const { window, stories, previous, settings, signal, now } = input;
  if (stories.length > settings.limits.max_stories) throw new Error("The request holds too many stories");
  const { graph, vectors } = input.clients;
  const started = performance.now();
  const tree = await readTopicTree(graph);
  const stored = captureStoredTree(tree);
  const ruleVersion = nameTopicRule(settings.topics);
  const changes = createChangeLog({ baseSnapshotId: input.baseSnapshotId, decidedAt: now, ruleVersion });
  carryTreeNames({ tree, previous, changes });
  const events = await viewWindowTree({ tree, stories: new Map(stories.map(story => [story.story_id, story])), vectors });

  // The tree knows when its topics were last fitted; the saved map may be older or gone.
  const lastFit = lastFullFit(tree);
  const fitReason: FitReason | null = planTreeFit({
    lastFit, recipeChanged: input.recipeChanged, previous, mode: input.mode, recipe: input.recipe,
    day: window.to, fitEveryDays: settings.cadence.fit_every_days,
  });
  // Between full fits, the unclaimed events are clustered again, into new topics, only when new ones arrived.
  const unclaimed = events.filter(row => row.event.topic_id === null);
  const clustered = fitReason !== null ? events : unclaimed;
  let fit: TreeTopicFit | null = null;
  if (fitReason !== null
    || (clustered.length >= settings.topics.hdbscan.min_cluster_size && clustered.some(row => isUnweighed(row.event)))) {
    fit = await fitTreeTopics({
      tree, events: clustered, continueTopics: fitReason !== null, previous, settings, embed: input.embed,
      signal: AbortSignal.any([signal, AbortSignal.timeout(settings.limits.fit_timeout_ms)]), changes, ruleVersion,
      baseSnapshotId: input.baseSnapshotId, day: window.to, now,
      activity: measureEventActivity(tree, Date.parse(now), settings.tree),
    });
  }
  const stage = {
    stage: fitReason === null ? "assign" : "fit", items: clustered.length,
    duration_ms: Math.round(performance.now() - started),
  };
  input.onStage?.(stage);

  const members = new Map<string, WindowEvent[]>();
  for (const row of events) {
    const { topic_id } = row.event;
    if (topic_id !== null) members.set(topic_id, [...members.get(topic_id) ?? [], row]);
  }
  const size = (id: string) => members.get(id)!.reduce((total, row) => total + row.stories.length, 0);
  const order = [...members.keys()].sort((a, b) => size(b) - size(a) || a.localeCompare(b));
  const indexOf = (row: WindowEvent) => row.event.topic_id === null ? -1 : order.indexOf(row.event.topic_id);
  const inWindow = new Set(events.flatMap(row => row.stories.map(story => story.story_id)));
  const savedSentences = new Map(previous?.topics.map(topic =>
    [topic.topic_key, topic.topic_sentences.filter(row => inWindow.has(row.story_id))]));
  const topics = order.map((id, index) => {
    const node = tree.topics.get(id)!;
    node.runs_seen += 1;
    return mapTopic(index, node, members.get(id)!, fit?.sentences.get(id) ?? savedSentences.get(id) ?? []);
  });
  const groups = mapStoryClusters(events, indexOf);
  const mapEvents = carryEventDigests(events.map(row => mapStoryEvent(row, indexOf(row))), previous?.events ?? []);

  const seen = new Set(previous?.story_groups.map(group => group.group_id) ?? []);
  const fresh = groups.filter(group => !seen.has(group.group_id));
  const unassigned = fresh.filter(group => group.topic_id === -1).length;
  const scores = fitReason !== null ? fit!.scores : {
    silhouette: previous!.metrics.silhouette, dbcv: previous!.metrics.dbcv, coherence_cv: previous!.metrics.coherence_cv,
  };
  const ceiling = input.targets.new_unassigned_share?.at_most ?? 1;
  const metrics = measureTopicQuality({
    groups, topics, events: mapEvents, scores,
    pairs: countSimilarPairs(order.map(id => members.get(id)!.map(row => row.topic)), settings.quality),
    arrivals: {
      new_story_groups: fresh.length,
      new_unassigned_share: fitReason !== null || fresh.length === 0 ? null : unassigned / fresh.length,
    },
    skipped: stories.length - inWindow.size,
  });
  const map = TopicMapSchema.parse({
    version: TRACK_TOPICS_VERSION,
    window,
    generated_at: now,
    recipe: input.recipe,
    generation: previous?.generation ?? null,
    fit_reason: fitReason,
    fitted_on: fitReason !== null ? window.to : lastFit!,
    refit_due: fitReason === null && (previous!.refit_due
      || (fresh.length >= settings.cadence.drift_min_groups && unassigned / fresh.length > ceiling)),
    briefing: null,
    topics,
    story_groups: groups,
    events: mapEvents,
    stories: events.flatMap(row => row.stories),
    metrics,
    quality: assessTopicQuality({ metrics, topics, events: mapEvents }, input.targets),
    sweep: fitReason !== null ? fit!.sweep : previous!.sweep,
    stages: [stage],
  } satisfies TopicMap);
  // Topics have settled for this run, so every event's second one is chosen again.
  await markSecondTopics({
    tree, eventIds: tree.events.keys(), vectors, rule: settings.tree,
    known: new Map(events.map(row => [row.event.id, row.topic])),
  });
  await writeTopicTree({ graph, stored, tree, aliases: fit?.aliases ?? [], changes: changes.changes(), now });
  return map;
}
