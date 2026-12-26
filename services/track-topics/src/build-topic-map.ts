/** What topics, events and story groups does one window of published stories form? */
import type { OperationMetadata } from "@idhazh/common-contracts";
import { extractArticleEventAnchors } from "../../cluster-stories/src/extract-event-anchors";
import { carryEventDigests } from "./carry-event-digests";
import { carryStoryTopics } from "./carry-story-topics";
import { orderByCentrality } from "./compare-vectors";
import {
  TopicMapSchema, TRACK_TOPICS_VERSION,
  type BuildTopicMapRequest, type Recipe, type StageTime, type Story, type StoryEvent, type StoryGroup, type TopicMap,
} from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { GroupedStories } from "./describe-topic-members";
import type { StoryEncoder } from "./encode-story-texts";
import { fitStoryTopics } from "./fit-story-topics";
import { formStoryTopics } from "./form-story-topics";
import { groupStoryReports } from "./group-story-reports";
import { linkStoryEvents, type LinkableGroup } from "./link-story-events";
import { assessTopicQuality, countSimilarPairs, measureTopicQuality } from "./measure-topic-quality";
import { planTopicRun } from "./plan-topic-run";
import { stripPublisherName } from "./strip-publisher-name";

export const documentText = (story: Pick<Story, "title" | "summary">) => `${story.title}. ${story.summary}`;

export const storyTime = (story: Story) => Date.parse(story.published_at ?? `${story.date}T00:00:00Z`);

function majorityTopic(groups: readonly StoryGroup[]): number {
  const votes = new Map<number, number>();
  for (const group of groups) {
    if (group.topic_id >= 0) votes.set(group.topic_id, (votes.get(group.topic_id) ?? 0) + group.story_ids.length);
  }
  return [...votes].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? -1;
}

export async function requireVectors(encoder: StoryEncoder, texts: string[], operation: OperationMetadata, signal: AbortSignal) {
  const vectors = await encoder.encode(texts, operation, signal);
  if (vectors.some(vector => vector === null)) throw new Error("The encoder skipped a required text");
  return vectors as number[][];
}

/** One story group as the event linker reads it. */
export function toLinkableGroup(
  groupId: string, members: readonly Story[], representative: Story, vector: readonly number[],
): LinkableGroup {
  const times = members.map(storyTime);
  return {
    group_id: groupId,
    text: documentText(representative),
    vector,
    anchors: extractArticleEventAnchors(representative),
    first_at: Math.min(...times),
    last_at: Math.max(...times),
  };
}

function linkGroups(
  grouped: GroupedStories, groups: readonly StoryGroup[], eventVectors: number[][], policy: TrackTopicsSettings["events"],
): StoryEvent[] {
  const linkable = groups.map((group, index) => toLinkableGroup(
    group.group_id, grouped.members[index]!, grouped.representatives[index]!, eventVectors[index]!));
  const groupById = new Map(groups.map(group => [group.group_id, group]));
  return linkStoryEvents(linkable, policy).map((event): StoryEvent => {
    const eventGroups = event.group_ids.map(id => groupById.get(id)!);
    const central = groupById.get(event.central_group_id)!;
    const storyIds = [central, ...eventGroups.filter(group => group !== central)].flatMap(group => group.story_ids);
    const stories = storyIds.map(id => grouped.byId.get(id)!);
    const published = stories.map(story => story.published_at).filter(value => value !== null).sort();
    return {
      event_id: `event-${event.central_group_id}`,
      topic_id: majorityTopic(eventGroups),
      group_ids: event.group_ids,
      central_group_id: event.central_group_id,
      story_ids: storyIds,
      source_count: new Set(stories.map(story => story.source_id)).size,
      first_published_at: published[0] ?? null,
      last_published_at: published.at(-1) ?? null,
      digest: null,
    };
  }).sort((a, b) => b.source_count - a.source_count || b.story_ids.length - a.story_ids.length
    || a.event_id.localeCompare(b.event_id));
}

export async function buildTopicMap(input: {
  request: BuildTopicMapRequest;
  root: string;
  directory: string;
  modelDirectory: string;
  settings: TrackTopicsSettings;
  encoder: StoryEncoder;
  operation: OperationMetadata;
  signal: AbortSignal;
  onStage?: (stage: StageTime) => void;
}): Promise<TopicMap> {
  const { request, settings, encoder, operation, signal } = input;
  if (request.stories.length > settings.limits.max_stories) throw new Error("The request holds too many stories");
  const stages: StageTime[] = [];
  const stage = async <T>(name: string, items: number, work: () => Promise<T>) => {
    const started = performance.now();
    const result = await work();
    const time = { stage: name, duration_ms: Math.round(performance.now() - started), items };
    stages.push(time);
    input.onStage?.(time);
    return result;
  };

  const encoded = await stage("embed", request.stories.length, () => encoder.encode(
    request.stories.map(story => settings.encoder.topic_prefix + documentText(story)), operation, signal));
  const vectorOf = new Map<string, number[]>();
  request.stories.forEach((story, index) => {
    const vector = encoded[index];
    if (vector) vectorOf.set(story.story_id, vector);
  });
  const usable = request.stories.filter(story => vectorOf.has(story.story_id));
  const members = groupStoryReports(usable)
    .map(group => orderByCentrality(group, story => vectorOf.get(story.story_id)!));
  const representatives = members.map(group => group[0]!);
  const grouped: GroupedStories = {
    members,
    representatives,
    vectors: representatives.map(story => vectorOf.get(story.story_id)!),
    byId: new Map(usable.map(story => [story.story_id, story])),
  };
  const recipe: Recipe = {
    encoder_model: encoder.identity.model_id,
    encoder_revision: encoder.identity.revision,
    preset_sha256: encoder.identity.preset_sha256,
    topic_prefix: settings.encoder.topic_prefix,
    event_prefix: settings.encoder.event_prefix,
    settings_version: settings.version,
  };

  const previous = request.previous;
  const fitReason = planTopicRun({
    previous, mode: request.mode, recipe, day: request.window.to, fitEveryDays: settings.cadence.fit_every_days,
  });
  let topicsAndGroups, fitted, arrivals, refitDue;
  if (fitReason === null && previous !== null) {
    const carried = await stage("assign", representatives.length, async () => carryStoryTopics(grouped, previous));
    topicsAndGroups = carried.placed;
    fitted = { scores: previous.metrics, sweep: previous.sweep, on: previous.fitted_on };
    arrivals = {
      new_story_groups: carried.fresh,
      new_unassigned_share: carried.fresh === 0 ? null : carried.unassigned / carried.fresh,
    };
    const ceiling = settings.quality.targets.new_unassigned_share?.at_most ?? 1;
    refitDue = previous.refit_due
      || (carried.fresh >= settings.cadence.drift_min_groups && carried.unassigned / carried.fresh > ceiling);
  } else {
    const fit = await stage("fit", representatives.length, () => fitStoryTopics({
      root: input.root,
      directory: input.directory,
      modelDirectory: input.modelDirectory,
      // Publisher names are dropped from what BERTopic reads for keywords; the vectors are unchanged.
      documents: representatives.map(story => stripPublisherName(documentText(story), story.source_name)),
      vectors: grouped.vectors,
      settings,
      embed: texts => requireVectors(encoder, texts.map(text => settings.encoder.topic_prefix + text), operation, signal),
      signal,
    }));
    topicsAndGroups = formStoryTopics({ grouped, fit, settings, previous, day: request.window.to });
    fitted = { scores: fit.scores, sweep: fit.sweep, on: request.window.to };
    const seen = new Set(previous?.story_groups.flatMap(group => group.story_ids) ?? []);
    arrivals = {
      new_story_groups: topicsAndGroups.groups.filter(group => !group.story_ids.some(id => seen.has(id))).length,
      new_unassigned_share: null,
    };
    refitDue = false;
  }
  const { groups, topics, topicVectors } = topicsAndGroups;

  const events = await stage("link", groups.length, async () => {
    const eventVectors = await requireVectors(
      encoder, representatives.map(story => settings.encoder.event_prefix + documentText(story)), operation, signal);
    return carryEventDigests(linkGroups(grouped, groups, eventVectors, settings.events), previous?.events ?? []);
  });

  const { silhouette, dbcv, coherence_cv } = fitted.scores;
  const metrics = measureTopicQuality({
    groups, topics, events, scores: { silhouette, dbcv, coherence_cv },
    pairs: countSimilarPairs(topicVectors, settings.quality), arrivals,
    skipped: request.stories.length - usable.length,
  });
  return TopicMapSchema.parse({
    version: TRACK_TOPICS_VERSION,
    window: request.window,
    generated_at: new Date().toISOString(),
    recipe,
    generation: previous?.generation ?? null,
    fit_reason: fitReason,
    fitted_on: fitted.on,
    refit_due: refitDue,
    briefing: null,
    topics,
    story_groups: groups,
    events,
    stories: usable,
    metrics,
    quality: assessTopicQuality({ metrics, topics, events }, settings.quality.targets),
    sweep: fitted.sweep,
    stages,
  } satisfies TopicMap);
}
