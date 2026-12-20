/** Own the Actions Work shard from admitted selection through local evidence delivery. */
import { appendFile, mkdir, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Sha256Schema } from "@idhazh/common-contracts";
import { loadConfig as loadProbeConfig } from "@idhazh/host-probes/config";
import { loadTaskPerformanceSettings, resolveTaskMemory } from "@idhazh/task-performance/config";
import { z } from "zod";
import { deliverWorkReceipts } from "../../digest-publisher/src/deliver-work-receipts";
import { loadDigestPublisherSettings } from "../../digest-publisher/src/read-digest-publisher-settings";
import { SafePersistDataCommitterSchema } from "../../../packages/data-delivery/src/index";
import { runRecordingTask } from "../../host-probes/src/api/run-recording-task";
import { runShardMemory } from "../../host-probes/src/diagnostics/shard-memory-cli";
import { prepareTaskCgroup } from "../../host-probes/src/task-cgroup/own-task-cgroup";
import { readCgroupToken, TASK_CGROUP_ENV } from "../../host-probes/src/task-cgroup/task-cgroup-source";
import { shouldScoreDigestRun } from "../src/build-digest-eval-row";
import { readDigestWorkSettings } from "../src/run-digest-shard";
import { captureWorkModel, closeAndRecordWorkModel, RuntimeOutcomeSchema, warnWork } from "./close-work-model";
import { prepareWorkVisualInput, readWorkVisualSettings, WORK_VISUAL_HISTORY_FILE } from "./prepare-work-visual-input";
import { readWorkDeliveryEvidence, WORK_RECEIPT_ROOTS } from "./read-work-receipts";
import { readWorkflowDigestShard } from "./read-workflow-digest-shard";
import { recordDigestShardLaunch } from "./record-digest-shard";
import { runDigestShardLaunch } from "./run-digest-shard";

const JOB_PATH = "backend/var/digest-work";
const MINUTE_MS = 60_000;
const Phase = z.enum(["prepare", "work", "run-owned", "close-model", "record"]);
type Layout = ReturnType<typeof workLayout>;

function workLayout(root: string) {
  const scratch = join(root, ...JOB_PATH.split("/"));
  return {
    root, scratch, configDirectory: join(root, "config"),
    performanceDirectory: join(scratch, WORK_RECEIPT_ROOTS.performance),
    stateRoot: join(scratch, WORK_RECEIPT_ROOTS.state),
  };
}

async function bindWork(layout: Layout, signal: AbortSignal, prepare = false) {
  const trusted = await readWorkflowDigestShard({
    root: layout.root, selectedArticlesPath: join(z.string().min(1).parse(process.env.RUNNER_TEMP),
      "digest-selection", "selected-articles.json"),
    controls: {
      date: process.env.WORK_DATE, dispatchCount: process.env.WORK_DISPATCH_COUNT,
      shard: process.env.WORK_SHARD, faithfulness: process.env.WORK_FAITHFULNESS,
    },
    actions: process.env, signal,
  });
  if (!prepare && trusted.selectionHash !== Sha256Schema.parse(process.env.WORK_SELECTION_SHA256)) {
    throw Object.assign(new Error("Work selection bytes changed after the shard was admitted"), { code: "selection_changed" });
  }
  const [settings, visuals] = await Promise.all([
    readDigestWorkSettings(layout.configDirectory), readWorkVisualSettings(layout.configDirectory),
  ]);
  const { writer, date, dispatchCount, shard, selectedArticlesPath, faithfulness } = trusted;
  const itemsDirectory = join(layout.root, "backend", "var", "run", date, "items");
  const common = { writer, dispatchCount, shard, selectedArticlesPath, itemsDirectory,
    ...(trusted.plan === undefined ? {} : { plan: trusted.plan }) };
  const work = {
    ...common, root: layout.root, performanceDirectory: layout.performanceDirectory, faithfulness,
    captureDirectory: join(layout.root, "backend", "var", "run", date, "captures"),
    evidenceDirectory: join(layout.root, "backend", "var", "evidence", date),
    visualAttemptStateRoot: layout.stateRoot,
    reportPromptBudget: true,
    ...(visuals.downgrade_enabled ? { visualHistoryPath: `${JOB_PATH}/${WORK_VISUAL_HISTORY_FILE}` } : {}),
  };
  const record = { ...common, stateRoot: layout.stateRoot, configDirectory: layout.configDirectory };
  return { trusted, settings, visuals, work, record };
}

async function prepare(layout: Layout, signal: AbortSignal) {
  const { trusted, settings, visuals } = await bindWork(layout, signal, true);
  await mkdir(layout.scratch, { mode: 0o700 });
  await mkdir(layout.performanceDirectory, { mode: 0o700 });
  if (trusted.hasItems && visuals.downgrade_enabled) {
    const minutes = trusted.plan?.controls.shard_timeout_minutes ?? settings.run.shard_timeout_minutes;
    const control = { deadline: performance.now() + minutes * MINUTE_MS, signal };
    const { limits } = await loadDigestPublisherSettings({ repository: layout.root, revision: trusted.writer.git_sha, control });
    await prepareWorkVisualInput({
      root: layout.root, revision: trusted.writer.git_sha, scratch: layout.scratch, date: trusted.date,
      lookbackDays: visuals.downgrade_lookback_days, control, limits,
    });
  }
  let memory = false;
  if (trusted.hasItems) {
    try {
      memory = resolveTaskMemory(process.env.MEMORY_PROFILING,
        await loadTaskPerformanceSettings(join(layout.configDirectory, "idhazh.json")));
      const probes = await loadProbeConfig(join(layout.configDirectory, "host-probes.json"));
      const source = prepareTaskCgroup(probes, process.env, memory);
      if (readCgroupToken(source) === null) warnWork(`work_cgroup_${source}`);
      await appendFile(z.string().min(1).parse(process.env.GITHUB_ENV), `${TASK_CGROUP_ENV}=${source}\n`);
    } catch { warnWork("work_cgroup_or_memory_unavailable"); }
  }
  await appendFile(z.string().min(1).parse(process.env.GITHUB_ENV),
    `WORK_SELECTION_SHA256=${trusted.selectionHash}\nWORK_MEMORY_ENABLED=${memory}\n`);
  const faithfulness = shouldScoreDigestRun(settings.observability, trusted.writer.run_id, trusted.faithfulness);
  await appendFile(z.string().min(1).parse(process.env.GITHUB_OUTPUT),
    `has_items=${trusted.hasItems}\nfaithfulness=${faithfulness}\n`);
}

async function work(layout: Layout, signal: AbortSignal) {
  const { trusted } = await bindWork(layout, signal);
  if (!trusted.hasItems) return 0;
  const memoryEnabled = z.enum(["true", "false"]).parse(process.env.WORK_MEMORY_ENABLED) === "true";
  const runtime = RuntimeOutcomeSchema.parse(process.env.MODEL_SERVER_OUTCOME);
  const samplerStop = new AbortController();
  const diagnostics = runtime === "success" && memoryEnabled ? (async () => {
    try {
      const probes = await loadProbeConfig(join(layout.configDirectory, "host-probes.json"));
      await runShardMemory("sample", probes, layout.root, process.env, samplerStop.signal);
      await runShardMemory("finish", probes, layout.root);
    } catch { warnWork("shard_memory_unavailable"); }
  })() : undefined;
  try {
    const writer = trusted.writer;
    return await runRecordingTask({
      root: layout.root, env: process.env,
      command: [process.execPath, fileURLToPath(import.meta.url), "run-owned"],
      configure: () => ({
        execution: {
          run_id: writer.run_id, attempt: writer.attempt, pipeline_name: "digest", shard: writer.shard,
          git_sha: writer.git_sha, accounting_days: [trusted.date], runner_job: "work",
        },
        memoryEnabled, taskCgroup: "digest-work",
      }),
    });
  } finally {
    samplerStop.abort();
    await diagnostics;
  }
}

async function runOwned(layout: Layout, signal: AbortSignal) {
  const { trusted, work } = await bindWork(layout, signal);
  const runtime = RuntimeOutcomeSchema.parse(process.env.MODEL_SERVER_OUTCOME);
  let outcome = runtime;
  try {
    if (runtime === "success") {
      console.log(JSON.stringify(await runDigestShardLaunch(work, signal)));
    } else if (runtime === "skipped" && trusted.hasItems) {
      throw new Error("The assigned Work shard did not start its model");
    }
  } catch (error) {
    if (runtime === "success") outcome = signal.aborted ? "cancelled" : "failure";
    throw error;
  } finally {
    await closeAndRecordWorkModel({
      ...layout, ...work, date: trusted.date,
      outcome: signal.aborted && runtime !== "skipped" ? "cancelled" : outcome,
      modelId: runtime === "success" ? process.env.WORK_MODEL_ID : undefined,
    });
  }
}

async function record(layout: Layout, signal: AbortSignal) {
  const { trusted, settings, record } = await bindWork(layout, signal);
  let recordFiles: Awaited<ReturnType<typeof recordDigestShardLaunch>>["completed_files"] = [];
  let recordError: { cause: unknown } | undefined;
  try {
    const recorded = await recordDigestShardLaunch(record);
    recordFiles = recorded.completed_files;
    console.log(JSON.stringify({ event: "digest_shard_recorded", status: recorded.status,
      items_planned: recorded.items_planned, items_recorded: recorded.items_recorded,
      eval_rows_recorded: recorded.eval_rows_recorded }));
  } catch (error) {
    warnWork("sealed_record_refused");
    recordError = { cause: error };
  }
  const { scopes, receipts } = await readWorkDeliveryEvidence({
    ...layout, date: trusted.date, writer: trusted.writer, recordFiles, warn: warnWork,
    assignedItemIds: new Set(trusted.selection.articles.filter(article => article.worker_assignment === trusted.shard)
      .map(article => article.item_id)),
  });
  const writesAllowed = z.enum(["true", "false"]).parse(process.env.WORK_DELIVERY_ALLOWED) === "true";
  if (writesAllowed && trusted.plan !== undefined) throw new Error("Independent Work cannot deliver Git writes");
  if (receipts.length === 0 || !writesAllowed) {
    if (recordError) throw recordError.cause;
    return;
  }
  const control = { deadline: performance.now() + settings.run.shard_timeout_minutes * MINUTE_MS, signal };
  const { limits, retry } = await loadDigestPublisherSettings({ repository: layout.root, revision: trusted.writer.git_sha, control });
  const result = await deliverWorkReceipts({
    repository: layout.root, sourceRoot: layout.scratch, scratchParent: layout.scratch, control, limits, retry,
    committer: SafePersistDataCommitterSchema.parse(await Bun.file(join(layout.configDirectory, "data-delivery.json")).json()),
    message: `work: ${trusted.date} shard ${trusted.shard}`, job: trusted.writer, date: trusted.date, scopes, receipts,
  });
  console.log(JSON.stringify({ event: "digest_work_delivery_completed", result }));
  if (recordError) throw recordError.cause;
}

if (import.meta.main) {
  const phase = Phase.parse(Bun.argv[2]);
  if (Bun.argv.length !== 3 || process.env.GITHUB_JOB !== "work") throw new Error("Expected the Actions Work job");
  const root = await realpath(resolve(process.cwd()));
  if (root !== await realpath(z.string().min(1).parse(process.env.GITHUB_WORKSPACE))) {
    throw new Error("Work must run in the Actions checkout");
  }
  const layout = workLayout(root);
  const controller = new AbortController();
  let stopped: number | undefined;
  const interrupt = () => { stopped ??= 130; controller.abort(); };
  const terminate = () => { stopped ??= 143; controller.abort(); };
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", terminate);
  try {
    const { signal } = controller;
    if (phase === "prepare") await prepare(layout, signal);
    else if (phase === "work") process.exitCode = await work(layout, signal);
    else if (phase === "run-owned") await runOwned(layout, signal);
    else if (phase === "close-model") await captureWorkModel(layout.root, layout.performanceDirectory,
      RuntimeOutcomeSchema.parse(process.env.MODEL_SERVER_OUTCOME));
    else await record(layout, signal);
  } catch (error) {
    const code: unknown = error instanceof Error ? Reflect.get(error, "code") : undefined;
    console.error(JSON.stringify({ event: "digest_work_job_failed", phase,
      reason: typeof code === "string" && /^[a-z0-9_]+$/iu.test(code)
        ? code : error instanceof Error ? error.name : "unknown" }));
    process.exitCode = 1;
  } finally {
    if (stopped !== undefined) process.exitCode = stopped;
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", terminate);
  }
}
