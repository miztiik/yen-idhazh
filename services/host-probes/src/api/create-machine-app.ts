/** Mount independent machine, task recording and source-text operations on one listener. */
import { join, resolve } from "node:path";
import { Hono } from "hono";
import { createFingerprintHandler, FINGERPRINT_PATH, HEALTH_PATH } from "@idhazh/host-fingerprints/api";
import { loadConfig as loadFingerprintConfig, loadSettings } from "@idhazh/host-fingerprints/config";
import type { ApiApplication, ApiBindings } from "@idhazh/serve-pipeline-apis/app";
import { RECORD_TASK_PERFORMANCE_PATH } from "@idhazh/task-performance/api";
import type { TaskPerformanceRecordingOptions } from "@idhazh/task-performance/api";
import { loadTaskPerformanceSettings } from "@idhazh/task-performance/config";
import type { TaskPerformanceExecution } from "@idhazh/task-performance/config";
import { configureJobProfiles, loadConfig } from "../config";
import {
  CACHE_LATENCY_PATH, createSampleHandler,
  REGISTER_TASK_PROCESS_PATH, SAMPLE_PATH, START_ITEM_WINDOW_PATH, START_TASK_PROFILE_PATH, STOP_ITEM_WINDOW_PATH, STOP_TASK_PROFILE_PATH,
} from "./server";
import { mountTaskPerformance } from "./mount-task-performance";
import { SOURCE_TEXT_PATHS } from "../source-text/declare-source-text-api";
import { createSourceTextApp } from "../source-text/create-source-text-app";

type FingerprintOptions = Parameters<typeof createFingerprintHandler>;
type ProbeOptions = Parameters<typeof createSampleHandler>;
export type MachineApiInputs = {
  fingerprint: {
    config: FingerprintOptions[0]; settings: FingerprintOptions[1]; options: FingerprintOptions[2];
    diagnostics?: FingerprintOptions[3];
  };
  probes: {
    config: ProbeOptions[0]; context?: ProbeOptions[1]; report?: ProbeOptions[2]; diagnostics?: ProbeOptions[3];
    taskCgroup?: ProbeOptions[4];
  };
  recording?: TaskPerformanceRecordingOptions;
};

export async function loadMachineApiInputs(
  root: string, outputRoot: string, registryPath = join(root, "config", "ledgers.json"),
  execution?: TaskPerformanceExecution, taskProfileMemoryEnabled?: boolean,
  taskCgroup?: ProbeOptions[4],
): Promise<MachineApiInputs> {
  const settingsPath = join(root, "config", "idhazh.json");
  const [config, settings, probes, recordingSettings] = await Promise.all([
    loadFingerprintConfig(join(root, "config", "host-fingerprints.json")),
    loadSettings(settingsPath),
    loadConfig(join(root, "config", "host-probes.json")),
    execution === undefined ? undefined : loadTaskPerformanceSettings(settingsPath),
  ]);
  const options = { outputRoot: resolve(root, outputRoot), registryPath };
  const fingerprintOptions: FingerprintOptions[2] = execution === undefined ? options : {
    ...options,
    admit: ({ date, writer }) => execution.accounting_days.includes(date)
      && writer.run_id === execution.run_id && writer.attempt === execution.attempt
      && writer.pipeline_name === execution.pipeline_name && writer.shard === execution.shard
      && writer.git_sha === execution.git_sha
      && (execution.runner_job === undefined || writer.job === execution.runner_job),
  };
  return {
    fingerprint: { config, settings, options: fingerprintOptions },
    probes: { config: probes, taskCgroup },
    ...(execution === undefined || recordingSettings === undefined ? {} : {
      recording: { ...options, execution, settings: {
        ...recordingSettings,
        observability: {
          ...recordingSettings.observability,
          memory_profiling_enabled: taskProfileMemoryEnabled ?? recordingSettings.observability.memory_profiling_enabled,
        },
      } },
    }),
  };
}

export function createMachineApp(input: MachineApiInputs): ApiApplication {
  const app = new Hono<{ Bindings: ApiBindings }>();
  const fingerprint = createFingerprintHandler(input.fingerprint.config, input.fingerprint.settings,
    input.fingerprint.options, input.fingerprint.diagnostics);
  const config = input.recording === undefined ? input.probes.config : configureJobProfiles(
    input.probes.config, input.recording.settings.observability.memory_profiling_enabled,
  );
  const probe = createSampleHandler(config, input.probes.context, input.probes.report, input.probes.diagnostics, input.probes.taskCgroup);
  const tasks = mountTaskPerformance(config.max_request_body_bytes, input.recording, input.probes.diagnostics?.writeEvent);
  const sourceText = createSourceTextApp({ config: config.source_text });
  app.all(FINGERPRINT_PATH, c => fingerprint(c.req.raw));
  app.all(HEALTH_PATH, c => fingerprint(c.req.raw));
  for (const path of [SAMPLE_PATH, START_TASK_PROFILE_PATH, STOP_TASK_PROFILE_PATH, START_ITEM_WINDOW_PATH,
    STOP_ITEM_WINDOW_PATH, REGISTER_TASK_PROCESS_PATH, CACHE_LATENCY_PATH]) {
    app.all(path, c => probe(c.req.raw));
  }
  app.all(RECORD_TASK_PERFORMANCE_PATH, c => tasks.fetch(c.req.raw));
  for (const path of SOURCE_TEXT_PATHS) app.all(path, c => sourceText.fetch(c.req.raw));
  app.notFound(c => c.json({ code: "NOT_FOUND" }, 404));
  app.onError(error => { throw error; });
  return {
    maxRequestBodyBytes: Math.max(
      input.fingerprint.config.max_input_bytes, input.probes.config.max_request_body_bytes, sourceText.maxRequestBodyBytes,
    ),
    idleTimeoutMode: "bounded",
    fetch: (request, bindings) => app.fetch(request, bindings),
    async close() {
      const results = await Promise.allSettled([probe.close(), tasks.close(), sourceText.close()]);
      const failures = results.flatMap(result => result.status === "rejected" ? [result.reason] : []);
      if (failures.length) throw new AggregateError(failures, "Machine application cleanup failed");
    },
  };
}
