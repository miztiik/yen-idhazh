/** Own the Actions Work shard from admitted selection through sealed evidence; it writes nothing to Git. */
import { appendFile, mkdir, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Sha256Schema } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { loadConfig as loadProbeConfig } from "@idhazh/host-probes/config";
import { runAdmittedServing } from "@idhazh/llama-serving/admitted-task";
import { requireMatchingModelObservation } from "@idhazh/llama-serving/model-observation";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { loadTaskPerformanceSettings, resolveTaskMemory } from "@idhazh/task-performance/config";
import { z } from "zod";
import { loadDigestPublisherSettings } from "../../digest-publisher/src/read-digest-publisher-settings";
import { runRecordingTask } from "../../host-probes/src/api/run-recording-task";
import { recordShardMemory } from "../../host-probes/src/diagnostics/shard-memory";
import { prepareTaskCgroup } from "../../host-probes/src/task-cgroup/own-task-cgroup";
import { readCgroupToken, TASK_CGROUP_ENV } from "../../host-probes/src/task-cgroup/task-cgroup-source";
import { shouldScoreDigestRun } from "../src/build-digest-eval-row";
import { admitDigestServing, requireObservedDigestPlan } from "../src/admit-digest-serving";
import { proveDigestServing } from "../src/prove-digest-serving";
import { digestWorkTraceContext } from "../src/read-digest-work-selection";
import { retainDigestServingLifecycle } from "../src/retain-digest-serving-lifecycle";
import { readDigestWorkSettings } from "../src/run-digest-shard";
import { recordOwnedDigestServing, warnWork } from "./record-owned-digest-serving";
import { prepareWorkVisualInput, readWorkVisualSettings, WORK_VISUAL_HISTORY_FILE } from "./prepare-work-visual-input";
import { WORK_RECEIPT_ROOTS } from "../../digest-publisher/src/derive-work-receipt-scopes";
import { readWorkflowDigestShard } from "./read-workflow-digest-shard";
import { recordWorkShardEvidence } from "./record-work-shard-evidence";
import { runDigestShardLaunch } from "./run-digest-shard";

const JOB_PATH = "backend/var/digest-work";
const MINUTE_MS = 60_000;
const Phase = z.enum(["prepare", "work", "run-owned", "record"]);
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
    storyFactsDirectory: join(layout.root, "backend", "var", "run", date, "story-facts"),
    visualAttemptStateRoot: layout.stateRoot,
    reportPromptBudget: true,
    ...(visuals.downgrade_enabled ? { visualHistoryPath: `${JOB_PATH}/${WORK_VISUAL_HISTORY_FILE}` } : {}),
  };
  const record = { ...common, stateRoot: layout.stateRoot, configDirectory: layout.configDirectory };
  return { trusted, settings, visuals, work, record };
}

async function prepare(layout: Layout, signal: AbortSignal) {
  const { trusted, settings, visuals } = await bindWork(layout, signal, true);
  if (trusted.plan !== undefined) requireObservedDigestPlan(trusted.plan);
  const admitted = trusted.hasItems ? admitDigestServing(process.env, trusted.plan) : undefined;
  if (admitted !== undefined) {
    const preset = await readServingPreset({ configRoot: layout.configDirectory });
    requireMatchingModelObservation(preset, admitted.observation);
  }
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
    `WORK_SELECTION_SHA256=${trusted.selectionHash}\nWORK_MEMORY_ENABLED=${memory}\n`
    + (admitted === undefined ? "" : [
      `LLAMA_MODEL_OBSERVATION=${JSON.stringify(admitted.observation)}`,
      `LLAMA_CPP_RELEASE=${JSON.stringify(admitted.release)}`, "",
    ].join("\n")));
  const faithfulness = shouldScoreDigestRun(settings.observability, trusted.writer.run_id, trusted.faithfulness);
  await appendFile(z.string().min(1).parse(process.env.GITHUB_OUTPUT),
    `has_items=${trusted.hasItems}\nfaithfulness=${faithfulness}\n`
    + (admitted === undefined ? "" : [
      `llama_cpp_build=${admitted.release.build}`, `llama_cpp_release=${JSON.stringify(admitted.release)}`,
      `model_observation=${JSON.stringify(admitted.observation)}`, "",
    ].join("\n")));
}

async function work(layout: Layout, signal: AbortSignal) {
  const { trusted } = await bindWork(layout, signal);
  if (!trusted.hasItems) return 0;
  const memoryEnabled = z.enum(["true", "false"]).parse(process.env.WORK_MEMORY_ENABLED) === "true";
  const writer = trusted.writer;
  return runRecordingTask({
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
}

async function runOwned(layout: Layout, signal: AbortSignal) {
  const { trusted, work } = await bindWork(layout, signal);
  if (!trusted.hasItems) return;
  const admitted = admitDigestServing(process.env, trusted.plan);
  const root = layout.root;
  const configRoot = layout.configDirectory;
  const { value, serving } = await runAdmittedServing({
    ...admitted, root, configRoot, signal, context: digestWorkTraceContext(trusted.plan),
    prove: task => proveDigestServing(root, configRoot, task),
    retainLifecycle: retainDigestServingLifecycle(root),
    async use(task) {
      const stop = new AbortController();
      const diagnostics = process.env.WORK_MEMORY_ENABLED !== "true" ? undefined : (async () => {
        try {
          const probes = await loadProbeConfig(join(configRoot, "host-probes.json"));
          const receipt = await recordShardMemory(probes, {
            root, signal: AbortSignal.any([stop.signal, task.signal]),
          }, task.modelPin);
          writeEventLine({ event: "shard_memory_completed", ...receipt });
        } catch { warnWork("shard_memory_unavailable"); }
      })();
      try {
        return { result: await runDigestShardLaunch(work, task.signal, task) };
      } catch (cause) {
        return { failure: { cause } };
      } finally {
        stop.abort();
        await diagnostics;
      }
    },
  });
  await recordOwnedDigestServing({
    ...layout, ...work, date: trusted.date, modelId: admitted.observation.model_id, serving,
    outcome: signal.aborted ? "cancelled" : value.failure === undefined ? "success" : "error",
  });
  if (value.failure !== undefined) throw value.failure.cause;
  process.stdout.write(`${JSON.stringify(value.result)}\n`);
}

async function record(layout: Layout, signal: AbortSignal) {
  const { trusted, record } = await bindWork(layout, signal);
  const { recordError } = await recordWorkShardEvidence({
    layout, date: trusted.date, writer: trusted.writer, record, warn: warnWork,
    assignedItemIds: new Set(trusted.selection.articles.filter(article => article.worker_assignment === trusted.shard)
      .map(article => article.item_id)),
  });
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
    else await record(layout, signal);
  } catch (error) {
    const code: unknown = error instanceof Error ? Reflect.get(error, "code") : undefined;
    writeEventLine({ event: "digest_work_job_failed", phase,
      reason: typeof code === "string" && /^[a-z0-9_]+$/iu.test(code)
        ? code : error instanceof Error ? error.name : "unknown" });
    process.exitCode = 1;
  } finally {
    if (stopped !== undefined) process.exitCode = stopped;
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", terminate);
  }
}
