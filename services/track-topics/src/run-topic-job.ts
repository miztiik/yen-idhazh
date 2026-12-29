/** Run one window's topic map through the track-topics API, or only place its new stories into the stored tree. */
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { addAuditRows, addJudgedRows } from "./add-judged-rows";
import { buildMetricRows, listHotValues, listPlacementValues } from "./build-metric-rows";
import { callTopicApi } from "./call-topic-api";
import {
  BuildTopicMapRequestSchema, DIGEST_EVENT_PATH, DigestEventResponseSchema, EXPLAIN_EVENT_PATH,
  ExplainEventResponseSchema, LINK_STORY_SETS_PATH, LinkStorySetsResponseSchema, SCORE_TOPIC_MAP_PATH,
  SUGGEST_TOPIC_NAMES_PATH, SuggestTopicNamesResponseSchema, TopicMapSchema, TRACK_TOPICS_VERSION, WRITE_BRIEFING_PATH,
  WriteBriefingResponseSchema,
} from "./declare-topic-contracts";
import { loadQualitySettings } from "./declare-quality-settings";
import { loadTrackTopicsSettings } from "./declare-topic-settings";
import { describeTopicMap } from "./describe-topic-map";
import { appendMetricRows } from "./hold-metric-rows";
import { readReplayFacts, writeReplayFacts } from "./hold-replay-facts";
import { mergeTreeDecisions, readCarriedDecisions, readTreeDecisions, writeTreeDecisions } from "./hold-tree-decisions";
import { readTreeRevisions, writeTreeRevisions } from "./hold-tree-revisions";
import { readHeldViewFacts, writeViewFacts } from "./hold-view-facts";
import { loadMetricRegistry } from "./load-metric-registry";
import { listRunTallies } from "./measure-lifecycle";
import { measureRunQuality } from "./measure-run-quality";
import { readReceipts } from "./measure-topic-stage";
import { NO_EVIDENCE, readPillEvidence } from "./open-pill-gate";
import { readPreviousMap } from "./read-previous-map";
import { readPublishedStories, windowDates } from "./read-published-stories";
import { readSettingsInForce } from "./read-settings-in-force";
import { readMachineFacts } from "./report/read-machine-facts";
import { readQualityFacts } from "./report/read-quality-facts";
import { renderReportPage } from "./report/render-report-page";
import { renderRunSummary } from "./report/render-run-summary";
import { runTreeBuild } from "./run-tree-build";
import { runTreePlacement } from "./run-tree-placement";
import { superviseTopicTask } from "./supervise-topic-task";
import { draftTopicTreeView, readJudgedAnswers, readPreviousView, writeTopicTreeView } from "./write-topic-tree-view";
import { composeHotStories, publishedHotStoriesPath, readHotStories, writeHotStories } from "./write-hot-stories";

const DEFAULT_OUT = "backend/var/track-topics/run";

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
      previous: { type: "string" }, mode: { type: "string" }, "allow-empty-start": { type: "boolean" },
      "carried-decisions": { type: "string", multiple: true },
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
  const post = <T>(origin: string, path: string, body: unknown, schema: z.ZodType<T>, signal: AbortSignal) =>
    callTopicApi(origin, path, body, schema, settings.limits.max_response_bytes, signal);
  const log = (message: string) => process.stdout.write(`${message}\n`);
  /** The window a build or a placement reads, its stories and the settings in force at its end. */
  const readWindow = async () => {
    const to = values.to ?? new Date().toISOString().slice(0, 10);
    const days = z.coerce.number().int().positive().max(90).parse(values.days ?? settings.window_days);
    const dates = windowDates(to, days);
    return {
      to, days, from: dates[0]!,
      stories: await readPublishedStories(root, settings.published_root, dates),
      settings: await readSettingsInForce(root, settings, to),
    };
  };

  if (command === "build") {
    const encoderBinding = values["encoder-binding"];
    if (encoderBinding === undefined) throw new Error("Run build under the text encoder task");
    const window = await readWindow();
    const previous = values.previous === undefined ? null
      : await readPreviousMap(resolve(root, values.previous), log);
    const carried = await readCarriedDecisions(values["carried-decisions"] ?? []);
    log(`Building a topic map from ${window.stories.length} stories, ${window.from} to ${window.to}`);
    const { map, decisions, revisions, facts, replayFacts } = await runTreeBuild({
      root, out, to: window.to, days: window.days, previous, stories: window.stories, encoderBinding, runId, attempt,
      signal: controller.signal, mode: BuildTopicMapRequestSchema.shape.mode.parse(values.mode ?? "auto"),
      settings: window.settings, allowEmptyStart: values["allow-empty-start"] ?? false, log,
    });
    await writeAtomic(mapFile, JSON.stringify(map));
    await writeTreeDecisions(join(root, out), mergeTreeDecisions(carried, decisions));
    await writeViewFacts(join(root, out), facts);
    await writeReplayFacts(join(root, out), replayFacts);
    await writeTreeRevisions(join(root, out), revisions);
    process.stdout.write(`${JSON.stringify({ fit_reason: map.fit_reason, ...map.metrics, stages: map.stages })}\n`);
  } else if (command === "place") {
    const encoderBinding = values["encoder-binding"];
    if (encoderBinding === undefined) throw new Error("Run place under the text encoder task");
    const window = await readWindow();
    log(`Placing the new stories among ${window.stories.length}, ${window.from} to ${window.to}`);
    const date = await runDay();
    const registry = await loadMetricRegistry(root);
    const listPath = publishedHotStoriesPath(window.settings);
    const lastList = await readHotStories(root, listPath);
    const evidence = await readPillEvidence(root, date, window.settings.hot, registry).catch((error: unknown) => {
      log(`::warning title=Hot topics::The pill's evidence was not read (${error instanceof Error ? error.name : "unknown"})`);
      return NO_EVIDENCE;
    });
    const countedAt = new Date();
    const { manifest, placement, ranked } = await runTreePlacement({
      root, out, to: window.to, days: window.days, stories: window.stories, encoderBinding, runId, attempt,
      signal: controller.signal, settings: window.settings, allowEmptyStart: values["allow-empty-start"] ?? false, log,
      ranking: {
        countedAt, refusedNames: evidence.refusedNames,
        hotTopics: lastList?.entries.filter(entry => entry.kind === "topic").map(entry => entry.entry_id) ?? [],
      },
    });
    await writeTreeDecisions(join(root, out), { joins: placement.decisions, links: placement.relations });
    if (ranked !== null) {
      const list = composeHotStories({
        ranking: ranked, gate: evidence.gate, countedAt, staleAfterHours: window.settings.hot.stale_after_hours,
      });
      await writeHotStories(join(root, out, "hot"), listPath, list);
      log(JSON.stringify({ hot_entries: list.entries.length, pilled: list.stories.length, gate: list.gate }));
    }
    await appendMetricRows(telemetry, buildMetricRows({
      registry, date,
      values: [
        ...listPlacementValues(placement.topic_coverage),
        ...listRunTallies({ recovered: placement.recovered_events, retired: placement.retired_events }),
        ...listHotValues(ranked?.home ?? null),
      ],
      runId: `${date}-${process.env.GITHUB_RUN_ID ?? "0"}`, population: "live",
      settingDigest: placement.setting_digest, judgeFingerprint: null,
    }));
    log(`Published snapshot ${manifest.snapshot_id}`);
  } else if (command === "describe") {
    const map = await readMap(mapFile);
    await supervised(null, async (origin, signal, health) => {
      if (health.generation === null) throw new Error("Run describe under the llama serving task");
      await describeTopicMap({
        map,
        settings,
        generation: health.generation,
        suggest: request => post(origin, SUGGEST_TOPIC_NAMES_PATH, request, SuggestTopicNamesResponseSchema, signal),
        digest: request => post(origin, DIGEST_EVENT_PATH, request, DigestEventResponseSchema, signal),
        explain: request => post(origin, EXPLAIN_EVENT_PATH, request, ExplainEventResponseSchema, signal),
        brief: request => post(origin, WRITE_BRIEFING_PATH, request, WriteBriefingResponseSchema, signal),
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
    const facts = await readHeldViewFacts(join(root, out));
    const revisions = await readTreeRevisions(join(root, out));
    await supervised(values["encoder-binding"], async (origin, signal) => {
      const scored = await post(origin, SCORE_TOPIC_MAP_PATH, { version: TRACK_TOPICS_VERSION, map }, TopicMapSchema, signal);
      await writeAtomic(mapFile, JSON.stringify(scored));
      process.stdout.write(`${JSON.stringify(scored.quality)}\n`);
      const rows = await measureRunQuality({
        root, map: scored, previous, revisions, settings: inForce, quality, registry, date,
        runId: process.env.GITHUB_RUN_ID ?? "0", signal,
        linkSets: request => post(origin, LINK_STORY_SETS_PATH, request, LinkStorySetsResponseSchema, signal),
        tree: facts !== null && facts.window.to === scored.window.to ? facts : null,
      });
      await appendMetricRows(telemetry, rows);
      process.stdout.write(`${JSON.stringify(Object.fromEntries(
        rows.map(row => [row.metric_id, row.numerator / row.denominator])))}\n`);
    });
    await addJudgedRows({
      ...await judgedRun(), map: await readMap(mapFile), encoderBinding: values["encoder-binding"],
      decisions: await readTreeDecisions(join(root, out)), revisions: revisions ?? [],
      eventFacts: facts !== null && facts.window.to === map.window.to ? facts.event_facts : [],
      frozenFacts: await readReplayFacts(join(root, out)),
    });
  } else if (command === "view") {
    const [map, facts] = await Promise.all([readMap(mapFile), readHeldViewFacts(join(root, out))]);
    if (facts === null || facts.window.to !== map.window.to) {
      process.stdout.write("::warning title=Topic view::This run kept no facts of its tree, so no view is drafted\n");
      return;
    }
    const run = await judgedRun();
    const quality = await loadQualitySettings(root);
    const judged = quality.judged === null ? null
      : await readJudgedAnswers(root, run.date, quality.judged.lookback_days);
    const view = draftTopicTreeView({
      facts, map, previous: await readPreviousView(root), judged, settings, runId: run.runId, now: new Date(),
    });
    await writeTopicTreeView(telemetry, view);
    process.stdout.write(`${JSON.stringify({ view: { topics: view.topics.length, events: view.events.length,
      changes: view.changes.length, days: view.cluster_days.map(day => day.clusters.length) } })}\n`);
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
      "Usage: run-topic-job <build|place|describe|score|view|report> [--out dir] [--to date] [--days count] [--previous file] [--mode auto|fit|update] [--allow-empty-start] [--carried-decisions file]...");
  }
}

if (import.meta.main) await main(process.argv.slice(2));
