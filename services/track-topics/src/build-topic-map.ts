/** What topics, events and story groups does one window of published stories form? */
import type { OperationMetadata } from "@idhazh/common-contracts";
import { extractArticleEventAnchors } from "../../cluster-stories/src/extract-event-anchors";
import { assignThreshold } from "./assign-story-topics";
import { cleanLine } from "./clean-model-line";
import { cosine, meanVector, orderByCentrality } from "./compare-vectors";
import {
  TopicMapSchema, TRACK_TOPICS_VERSION,
  type BuildTopicMapRequest, type Story, type StoryEvent, type StoryGroup, type Topic, type TopicMap, type TopicSentence,
} from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { StoryEncoder } from "./encode-story-texts";
import { fitStoryTopics } from "./fit-story-topics";
import { groupStoryReports } from "./group-story-reports";
import { linkStoryEvents, type LinkableGroup } from "./link-story-events";
import { distinctKeywords, keywordTitle } from "./label-story-topic";
import { assessTopicQuality, countSimilarPairs, measureTopicQuality } from "./measure-topic-quality";
import { splitSentences } from "./split-sentences";

const CENTRAL_STORIES = 5;

export const documentText = (story: Pick<Story, "title" | "summary">) => `${story.title}. ${story.summary}`;

/** LimTopic's topic sentence: the sentence that opens one representative story. */
function topicSentence(story: Story, chars: number): TopicSentence {
  const lead = splitSentences(cleanLine(story.summary))[0] ?? cleanLine(story.title);
  return { story_id: story.story_id, sentence: lead.slice(0, chars) };
}

const storyTime = (story: Story) => Date.parse(story.published_at ?? `${story.date}T00:00:00Z`);

function majorityTopic(groups: readonly StoryGroup[]): number {
  const votes = new Map<number, number>();
  for (const group of groups) {
    if (group.topic_id >= 0) votes.set(group.topic_id, (votes.get(group.topic_id) ?? 0) + group.story_ids.length);
  }
  return [...votes].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? -1;
}

async function requireVectors(encoder: StoryEncoder, texts: string[], operation: OperationMetadata, signal: AbortSignal) {
  const vectors = await encoder.encode(texts, operation, signal);
  if (vectors.some(vector => vector === null)) throw new Error("The encoder skipped a required text");
  return vectors as number[][];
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
  onStage?: (stage: "embed" | "fit" | "link", items: number, elapsedMs: number) => void;
}): Promise<TopicMap> {
  const { request, settings, encoder, operation, signal } = input;
  if (request.stories.length > settings.limits.max_stories) throw new Error("The request holds too many stories");
  const timings: Record<string, number> = {};
  const stage = async <T>(name: "embed" | "fit" | "link", items: number, work: () => Promise<T>) => {
    const started = performance.now();
    const result = await work();
    timings[name] = Math.round(performance.now() - started);
    input.onStage?.(name, items, timings[name]!);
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
  const byId = new Map(usable.map(story => [story.story_id, story]));
  const members = groupStoryReports(usable)
    .map(group => orderByCentrality(group, story => vectorOf.get(story.story_id)!));
  const representatives = members.map(group => group[0]!);
  const representativeVectors = representatives.map(story => vectorOf.get(story.story_id)!);

  const fit = await stage("fit", representatives.length, () => fitStoryTopics({
    root: input.root,
    directory: input.directory,
    modelDirectory: input.modelDirectory,
    documents: representatives.map(documentText),
    vectors: representativeVectors,
    settings,
    embed: texts => requireVectors(encoder, texts.map(text => settings.encoder.topic_prefix + text), operation, signal),
    signal,
  }));

  const groups: StoryGroup[] = members.map((group, index) => ({
    group_id: group[0]!.story_id,
    story_ids: group.map(story => story.story_id),
    central_story_id: group[0]!.story_id,
    topic_id: fit.topics[index]!,
    probability: fit.probabilities[index]!,
  }));

  const topicIds = [...new Set(fit.topics.filter(topic => topic >= 0))].sort((a, b) => a - b);
  const topicVectors: number[][][] = [];
  const topics: Topic[] = topicIds.map(topicId => {
    const rows = groups.map((group, index) => ({ group, index })).filter(row => row.group.topic_id === topicId);
    const vectors = rows.map(row => representativeVectors[row.index]!);
    topicVectors.push(vectors);
    const centroid = meanVector(vectors);
    const stories = rows.flatMap(row => row.group.story_ids.map(id => byId.get(id)!));
    const keywords = distinctKeywords((fit.keywords[String(topicId)] ?? []).map(([term, score]) => ({ term, score })));
    return {
      topic_id: topicId,
      label: keywordTitle(keywords.map(keyword => keyword.term)),
      summary: null,
      label_reason: "not_labelled" as const,
      label_faithfulness: null,
      keywords,
      topic_sentences: (fit.representatives[String(topicId)] ?? [])
        .map(index => topicSentence(representatives[index]!, settings.labels.sentence_chars)),
      story_count: stories.length,
      source_count: new Set(stories.map(story => story.source_id)).size,
      central_story_ids: orderByCentrality(rows, row => representativeVectors[row.index]!)
        .slice(0, CENTRAL_STORIES).map(row => row.group.central_story_id),
      centroid,
      assign_threshold: assignThreshold(
        vectors.map(vector => cosine(vector, centroid)), settings.topics.assign_percentile, settings.topics.assign_floor),
    };
  });

  const events = await stage("link", groups.length, async () => {
    const eventVectors = await requireVectors(
      encoder, representatives.map(story => settings.encoder.event_prefix + documentText(story)), operation, signal);
    const linkable: LinkableGroup[] = groups.map((group, index) => {
      const times = members[index]!.map(storyTime);
      return {
        group_id: group.group_id,
        text: documentText(representatives[index]!),
        vector: eventVectors[index]!,
        anchors: extractArticleEventAnchors(representatives[index]!),
        first_at: Math.min(...times),
        last_at: Math.max(...times),
      };
    });
    const groupById = new Map(groups.map(group => [group.group_id, group]));
    return linkStoryEvents(linkable, settings.events).map((event): StoryEvent => {
      const eventGroups = event.group_ids.map(id => groupById.get(id)!);
      const central = groupById.get(event.central_group_id)!;
      const storyIds = [central, ...eventGroups.filter(group => group !== central)].flatMap(group => group.story_ids);
      const stories = storyIds.map(id => byId.get(id)!);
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
  });

  const metrics = measureTopicQuality({
    groups, topics, events, scores: fit.scores, pairs: countSimilarPairs(topicVectors, settings.quality),
    skipped: request.stories.length - usable.length,
  });
  return TopicMapSchema.parse({
    version: TRACK_TOPICS_VERSION,
    window: request.window,
    generated_at: new Date().toISOString(),
    recipe: {
      encoder_model: encoder.identity.model_id,
      encoder_revision: encoder.identity.revision,
      preset_sha256: encoder.identity.preset_sha256,
      topic_prefix: settings.encoder.topic_prefix,
      event_prefix: settings.encoder.event_prefix,
      settings_version: settings.version,
    },
    topics,
    story_groups: groups,
    events,
    stories: usable,
    metrics,
    quality: assessTopicQuality({ metrics, topics, events }, settings.quality.targets),
    sweep: fit.sweep,
    timings_ms: timings,
  } satisfies TopicMap);
}
