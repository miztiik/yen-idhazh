/** Which topics and events still need the model's words, and how does a built map get them? */
import { isDeepStrictEqual } from "node:util";
import type { z } from "zod";
import { checkStoredNames } from "./check-topic-name";
import {
  DigestEventRequestSchema, TRACK_TOPICS_VERSION, WriteBriefingRequestSchema,
  type DigestEventResponseSchema, type GenerationRecipe, type Story, type StoryEvent, type SuggestTopicNamesRequest,
  type SuggestTopicNamesResponse, type TopicMap, type WriteBriefingResponseSchema,
} from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { keywordTitle } from "./label-story-topic";
import { listTopicClusters } from "./list-topic-clusters";
import { recordStage } from "./record-stage-time";
import { requestTopicName } from "./request-topic-name";

/** The central report, the newest one, and one from each earlier stretch, preferring a source not yet heard. */
export function chooseReports(event: StoryEvent, stories: Map<string, Story>, limit: number): Story[] {
  const seenAt = (story: Story) => story.published_at ?? story.date;
  const [central, ...rest] = event.story_ids.map(id => stories.get(id)!);
  const timeline = rest.sort((a, b) => seenAt(a).localeCompare(seenAt(b)));
  const newest = timeline.pop();
  if (newest === undefined) return [central!];
  const slots = Math.min(limit - 2, timeline.length);
  const heard = new Set([central!.source_id, newest.source_id]);
  const earlier = Array.from({ length: slots }, (_, slot) => {
    const stretch = timeline.slice(
      Math.floor(slot * timeline.length / slots), Math.floor((slot + 1) * timeline.length / slots)).reverse();
    const story = stretch.find(candidate => !heard.has(candidate.source_id)) ?? stretch[0]!;
    heard.add(story.source_id);
    return story;
  });
  return [central!, ...earlier, newest];
}

/** A new model or prompt writes every name and digest again. */
function forgetModelText(map: TopicMap) {
  for (const topic of map.topics) {
    Object.assign(topic, {
      label: keywordTitle(topic.keywords.map(keyword => keyword.term)), summary: null,
      label_reason: "not_labelled", label_check: "not_checked", label_faithfulness: null,
    });
  }
  for (const event of map.events) event.digest = null;
  map.briefing = null;
}

export async function describeTopicMap(input: {
  map: TopicMap;
  settings: TrackTopicsSettings;
  generation: GenerationRecipe;
  suggest: (request: SuggestTopicNamesRequest) => Promise<SuggestTopicNamesResponse>;
  digest: (request: z.infer<typeof DigestEventRequestSchema>) => Promise<z.infer<typeof DigestEventResponseSchema>>;
  brief: (request: z.infer<typeof WriteBriefingRequestSchema>) => Promise<z.infer<typeof WriteBriefingResponseSchema>>;
  save: (map: TopicMap) => Promise<void>;
}): Promise<void> {
  const { map, settings } = input;
  if (map.generation !== null && !isDeepStrictEqual(map.generation, input.generation)) forgetModelText(map);
  map.generation = input.generation;
  const stories = new Map(map.stories.map(story => [story.story_id, story]));
  const timed = async <T>(stage: string, work: readonly T[], run: (item: T) => Promise<void>) => {
    const started = performance.now();
    for (const item of work) await run(item);
    map.stages = recordStage(map.stages, { stage, items: work.length, duration_ms: Math.round(performance.now() - started) });
    await input.save(map);
  };

  const unnamed = [...map.topics].sort((a, b) => b.story_count - a.story_count).slice(0, settings.labels.max_topics)
    .filter(topic => topic.label_reason === "not_labelled");
  const clusters = listTopicClusters(map);
  await timed("label", unnamed, async topic => {
    const name = await input.suggest(requestTopicName({ topic, topics: map.topics, clusters, settings: settings.labels }));
    Object.assign(topic, { label: name.title, summary: name.summary, label_reason: name.reason, label_check: name.check });
  });
  // Every name, carried or new, is read against today's members and every other name.
  checkStoredNames(map.topics, clusters, settings.labels);

  const events = map.events.filter(event => event.story_ids.length >= 2).slice(0, settings.digests.max_events)
    .filter(event => event.digest === null);
  await timed("digest", events, async event => {
    const reports = chooseReports(event, stories, settings.digests.max_reports);
    const { digest } = await input.digest(DigestEventRequestSchema.parse({
      version: TRACK_TOPICS_VERSION,
      reports: reports.map(story => ({
        story_id: story.story_id, date: story.date, source_name: story.source_name, title: story.title,
        summary: story.summary,
      })),
    }));
    event.digest = digest;
    await input.save(map);
  });

  // The briefing is written again every run: the biggest events change daily.
  const covered = map.events.flatMap(event => event.digest === null ? [] : [event.digest])
    .slice(0, settings.briefing.events);
  await timed("briefing", covered.length === 0 ? [] : [covered], async digests => {
    const { briefing } = await input.brief(WriteBriefingRequestSchema.parse({
      version: TRACK_TOPICS_VERSION,
      window: map.window,
      events: digests.map(digest => ({ headline: digest.headline.slice(0, 500), summary: digest.summary })),
    }));
    map.briefing = briefing;
  });
}
