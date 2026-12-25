/** Run one window's topic map through the track-topics API: build it, name it, then report it. */
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import {
  BUILD_TOPIC_MAP_PATH, BuildTopicMapRequestSchema, DIGEST_EVENT_PATH, DigestEventRequestSchema,
  DigestEventResponseSchema, LABEL_TOPIC_PATH, LabelTopicRequestSchema, LabelTopicResponseSchema,
  SCORE_TOPIC_MAP_PATH, TopicMapSchema, TRACK_TOPICS_VERSION, type Story, type StoryEvent, type TopicMap,
} from "./declare-topic-contracts";
import { loadTrackTopicsSettings, type TrackTopicsSettings } from "./declare-topic-settings";
import { mountTopicLabels } from "./mount-topic-labels";
import { readPublishedStories, windowDates } from "./read-published-stories";
import { renderRunSummary, renderTopicPage } from "./render-topic-report";
import { superviseTopicTask } from "./supervise-topic-task";

const DEFAULT_OUT = "backend/var/track-topics/run";

async function call<T>(
  origin: string, path: string, body: unknown, schema: z.ZodType<T>, settings: TrackTopicsSettings, signal: AbortSignal,
): Promise<T> {
  const response = await fetch(new URL(path, origin), {
    method: "POST", redirect: "error", proxy: "", timeout: false, signal,
    headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  } as RequestInit & { timeout: false });
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new Error(`${path} refused with status ${response.status}`);
  }
  return schema.parse(await readOwnedResponse(response, settings.limits.max_response_bytes));
}

async function writeAtomic(path: string, content: string) {
  await writeFile(`${path}.tmp`, content);
  await rename(`${path}.tmp`, path);
}

const readMap = async (file: string) => TopicMapSchema.parse(JSON.parse(await readFile(file, "utf8")));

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

export async function describeTopicMap(input: {
  map: TopicMap;
  settings: TrackTopicsSettings;
  label: (request: z.infer<typeof LabelTopicRequestSchema>) => Promise<z.infer<typeof LabelTopicResponseSchema>>;
  digest: (request: z.infer<typeof DigestEventRequestSchema>) => Promise<z.infer<typeof DigestEventResponseSchema>>;
  save: (map: TopicMap) => Promise<void>;
}): Promise<void> {
  const { map, settings } = input;
  const stories = new Map(map.stories.map(story => [story.story_id, story]));
  for (const topic of [...map.topics].sort((a, b) => b.story_count - a.story_count).slice(0, settings.labels.max_topics)) {
    const sentences = topic.topic_sentences.length > 0
      ? topic.topic_sentences.map(row => row.sentence)
      : topic.central_story_ids.map(id => stories.get(id)!.title);
    const label = await input.label(LabelTopicRequestSchema.parse({
      version: TRACK_TOPICS_VERSION,
      keywords: topic.keywords.slice(0, settings.labels.keywords).map(keyword => keyword.term.slice(0, 200)),
      sentences: sentences.slice(0, settings.labels.sentences).map(sentence => sentence.slice(0, settings.labels.sentence_chars)),
    }));
    Object.assign(topic, { label: label.title, summary: label.summary, label_reason: label.reason });
  }
  await input.save(map);
  const events = map.events.filter(event => event.story_ids.length >= 2).slice(0, settings.digests.max_events);
  for (const event of events) {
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
  }
}

async function main(argv: readonly string[]) {
  const { positionals, values } = parseArgs({
    args: [...argv], allowPositionals: true,
    options: {
      out: { type: "string" }, to: { type: "string" }, days: { type: "string" }, "encoder-binding": { type: "string" },
    },
  });
  const [command] = positionals;
  const root = process.cwd();
  const out = values.out ?? DEFAULT_OUT;
  const mapFile = join(root, out, "topic-map.json");
  const settings = await loadTrackTopicsSettings(root);
  const runId = process.env.GITHUB_RUN_ID ?? "local";
  const attempt = Number(process.env.GITHUB_RUN_ATTEMPT ?? "1");
  const controller = new AbortController();
  const stop = () => controller.abort(new Error("The topic job was cancelled"));
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  await mkdir(join(root, out), { recursive: true });
  const supervised = (encoderBinding: string | null, request: Parameters<typeof superviseTopicTask>[0]["request"]) =>
    superviseTopicTask({
      root, directory: `${out}/server`, modelDirectory: `${out}/model`, runId, attempt, encoderBinding,
      signal: controller.signal, request,
    });

  if (command === "build") {
    if (values["encoder-binding"] === undefined) throw new Error("Run build under the text encoder task");
    const to = values.to ?? new Date().toISOString().slice(0, 10);
    const days = z.coerce.number().int().positive().max(90).parse(values.days ?? settings.window_days);
    const dates = windowDates(to, days);
    const stories = await readPublishedStories(root, settings.published_root, dates);
    const request = BuildTopicMapRequestSchema.parse({
      version: TRACK_TOPICS_VERSION, window: { from: dates[0]!, to }, stories,
    });
    console.log(`Building a topic map from ${stories.length} stories, ${dates[0]} to ${to}`);
    await supervised(values["encoder-binding"], async (origin, signal) => {
      const map = await call(origin, BUILD_TOPIC_MAP_PATH, request, TopicMapSchema, settings, signal);
      await writeAtomic(mapFile, JSON.stringify(map));
      console.log(JSON.stringify({ ...map.metrics, timings_ms: map.timings_ms }));
    });
  } else if (command === "describe") {
    const map = await readMap(mapFile);
    await supervised(null, async (origin, signal, health) => {
      if (!health.capabilities.generation) throw new Error("Run describe under the llama serving task");
      await describeTopicMap({
        map,
        settings,
        label: request => call(origin, LABEL_TOPIC_PATH, request, LabelTopicResponseSchema, settings, signal),
        digest: request => call(origin, DIGEST_EVENT_PATH, request, DigestEventResponseSchema, settings, signal),
        save: updated => writeAtomic(mapFile, JSON.stringify(updated)),
      });
      await mountTopicLabels({
        root, modelDirectory: join(root, out, "model"), topics: map.topics,
        timeoutMs: settings.limits.worker_timeout_ms, signal,
      });
    });
  } else if (command === "score") {
    if (values["encoder-binding"] === undefined) throw new Error("Run score under the text encoder task");
    const map = await readMap(mapFile);
    await supervised(values["encoder-binding"], async (origin, signal) => {
      const scored = await call(origin, SCORE_TOPIC_MAP_PATH, { version: TRACK_TOPICS_VERSION, map }, TopicMapSchema, settings, signal);
      await writeAtomic(mapFile, JSON.stringify(scored));
      console.log(JSON.stringify(scored.quality));
    });
  } else if (command === "report") {
    const map = await readMap(mapFile);
    const summary = renderRunSummary(map);
    await writeAtomic(join(root, out, "topic-report.html"), renderTopicPage(map));
    await writeAtomic(join(root, out, "summary.md"), summary);
    if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary);
  } else {
    throw new Error("Usage: run-topic-job <build|describe|score|report> [--out dir] [--to date] [--days count]");
  }
}

if (import.meta.main) await main(process.argv.slice(2));
