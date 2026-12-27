/** Run one window's topic map through the track-topics API: build it, name it, score it, then report it. */
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { addAuditRows, addJudgedRows } from "./add-judged-rows";
import {
  BUILD_TOPIC_MAP_PATH, BuildTopicMapRequestSchema, DIGEST_EVENT_PATH, DigestEventResponseSchema,
  LINK_STORY_SETS_PATH, LinkStorySetsResponseSchema, SCORE_TOPIC_MAP_PATH, SUGGEST_TOPIC_NAMES_PATH,
  SuggestTopicNamesResponseSchema, TopicMapSchema, TRACK_TOPICS_VERSION, WRITE_BRIEFING_PATH, WriteBriefingResponseSchema,
} from "./declare-topic-contracts";
import { loadQualitySettings } from "./declare-quality-settings";
import { loadTrackTopicsSettings, type TrackTopicsSettings } from "./declare-topic-settings";
import { describeTopicMap } from "./describe-topic-map";
import { appendMetricRows } from "./hold-metric-rows";
import { loadMetricRegistry } from "./load-metric-registry";
import { measureRunQuality } from "./measure-run-quality";
import { readReceipts } from "./measure-topic-stage";
import { readPreviousMap } from "./read-previous-map";
import { readPublishedStories, windowDates } from "./read-published-stories";
import { readSettingsInForce } from "./read-settings-in-force";
import { readMachineFacts } from "./report/read-machine-facts";
import { readQualityFacts } from "./report/read-quality-facts";
import { renderReportPage } from "./report/render-report-page";
import { renderRunSummary } from "./report/render-run-summary";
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

async function main(argv: readonly string[]) {
  const { positionals, values } = parseArgs({
    args: [...argv], allowPositionals: true,
    options: {
      out: { type: "string" }, to: { type: "string" }, days: { type: "string" }, "encoder-binding": { type: "string" },
      previous: { type: "string" }, mode: { type: "string" },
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
  const telemetry = join(root, out, "telemetry");
  const runDay = async () =>
    (await readReceipts(join(telemetry, "receipts.json")))?.date ?? new Date().toISOString().slice(0, 10);
  const judgedRun = async () => {
    const date = await runDay();
    return { root, telemetry, date, runId: `${date}-${process.env.GITHUB_RUN_ID ?? "0"}`, signal: controller.signal };
  };
  const supervised = (encoderBinding: string | null, request: Parameters<typeof superviseTopicTask>[0]["request"]) =>
    superviseTopicTask({
      root, directory: `${out}/server`, runId, attempt, encoderBinding,
      signal: controller.signal, request,
    });

  if (command === "build") {
    if (values["encoder-binding"] === undefined) throw new Error("Run build under the text encoder task");
    const to = values.to ?? new Date().toISOString().slice(0, 10);
    const days = z.coerce.number().int().positive().max(90).parse(values.days ?? settings.window_days);
    const dates = windowDates(to, days);
    const stories = await readPublishedStories(root, settings.published_root, dates);
    const previous = values.previous === undefined ? null
      : await readPreviousMap(resolve(root, values.previous), message => process.stdout.write(`${message}\n`));
    const request = BuildTopicMapRequestSchema.parse({
      version: TRACK_TOPICS_VERSION, window: { from: dates[0]!, to }, stories, mode: values.mode ?? "auto", previous,
    });
    process.stdout.write(`Building a topic map from ${stories.length} stories, ${dates[0]} to ${to}\n`);
    await supervised(values["encoder-binding"], async (origin, signal) => {
      const map = await call(origin, BUILD_TOPIC_MAP_PATH, request, TopicMapSchema, settings, signal);
      await writeAtomic(mapFile, JSON.stringify(map));
      process.stdout.write(`${JSON.stringify({ fit_reason: map.fit_reason, ...map.metrics, stages: map.stages })}\n`);
    });
  } else if (command === "describe") {
    const map = await readMap(mapFile);
    await supervised(null, async (origin, signal, health) => {
      if (health.generation === null) throw new Error("Run describe under the llama serving task");
      await describeTopicMap({
        map,
        settings,
        generation: health.generation,
        suggest: request => call(origin, SUGGEST_TOPIC_NAMES_PATH, request, SuggestTopicNamesResponseSchema, settings, signal),
        digest: request => call(origin, DIGEST_EVENT_PATH, request, DigestEventResponseSchema, settings, signal),
        brief: request => call(origin, WRITE_BRIEFING_PATH, request, WriteBriefingResponseSchema, settings, signal),
        save: updated => writeAtomic(mapFile, JSON.stringify(updated)),
      });
    });
    await addAuditRows({ ...await judgedRun(), map });
  } else if (command === "score") {
    if (values["encoder-binding"] === undefined) throw new Error("Run score under the text encoder task");
    const map = await readMap(mapFile);
    const quality = await loadQualitySettings(root);
    const registry = await loadMetricRegistry(root);
    const previous = values.previous === undefined ? null
      : await readPreviousMap(resolve(root, values.previous), () => {});
    if (previous === null) process.stdout.write("No saved map of this format, so no ID retention is measured\n");
    const date = await runDay();
    const inForce = await readSettingsInForce(root, settings, date);
    await supervised(values["encoder-binding"], async (origin, signal) => {
      const scored = await call(origin, SCORE_TOPIC_MAP_PATH, { version: TRACK_TOPICS_VERSION, map }, TopicMapSchema, settings, signal);
      await writeAtomic(mapFile, JSON.stringify(scored));
      process.stdout.write(`${JSON.stringify(scored.quality)}\n`);
      const rows = await measureRunQuality({
        root, map: scored, previous, settings: inForce, quality, registry, date,
        runId: process.env.GITHUB_RUN_ID ?? "0", signal,
        linkSets: request => call(origin, LINK_STORY_SETS_PATH, request, LinkStorySetsResponseSchema, settings, signal),
      });
      await appendMetricRows(telemetry, rows);
      process.stdout.write(`${JSON.stringify(Object.fromEntries(
        rows.map(row => [row.metric_id, row.numerator / row.denominator])))}\n`);
    });
    await addJudgedRows({ ...await judgedRun(), map: await readMap(mapFile), encoderBinding: values["encoder-binding"] });
  } else if (command === "report") {
    const map = await readMap(mapFile);
    const machine = readMachineFacts();
    const quality = await readQualityFacts(root, telemetry);
    const summary = renderRunSummary(map, machine, quality);
    await writeAtomic(join(root, out, "topic-report.html"),
      renderReportPage(map, { machine, digestFloor: settings.digests.faithfulness_floor, quality }));
    await writeAtomic(join(root, out, "summary.md"), summary);
    if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary);
  } else {
    throw new Error(
      "Usage: run-topic-job <build|describe|score|report> [--out dir] [--to date] [--days count] [--previous file] [--mode auto|fit|update]");
  }
}

if (import.meta.main) await main(process.argv.slice(2));
