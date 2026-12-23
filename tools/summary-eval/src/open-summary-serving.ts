/** Bind one observed preparation to the shared serving task and retain phase evidence. */
import { appendFileSync, mkdirSync, openSync, closeSync } from "node:fs";
import { join } from "node:path";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { verifyObservedModelAssets, withVerifiedObservedNativeRuntime } from "@idhazh/llama-serving/prepare-native-assets";
import { runServingTask, type ServingTaskClient } from "@idhazh/llama-serving/serving-task";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { LoadedModelSchema, ServerOutcomeSchema, WorkflowError } from "./contracts/summary-eval-artifacts.schema";
import type {
  CompleteObservedPreparation, FailureCode, LoadedModel, ServerOutcome,
} from "./contracts/summary-eval-artifacts.schema";
import type { WorkflowSettings } from "./contracts/workflow-settings.schema";
import {
  probeServerTurnMarkers, proveEvaluationDecoder, type DerivedTurnMarkers, type EvaluationGenerationModel,
} from "./derive-turn-markers";

type BoundGeneration = {
  client: ServingTaskClient["client"];
  model: EvaluationGenerationModel;
  loaded: LoadedModel;
  markers: DerivedTurnMarkers;
  signal: AbortSignal;
};
const logSeverity = { DEBUG: 10, INFO: 20, WARNING: 30, ERROR: 40, CRITICAL: 50 };

export class SummaryServingSession {
  readonly #open = Promise.withResolvers<BoundGeneration>();
  readonly #drain = Promise.withResolvers<void>();
  readonly #logFilename: string;
  #logAvailable = false;
  #lifetime: Promise<void> | undefined;
  #startup: ServerOutcome["startup"] = "not_started";
  #shutdown: ServerOutcome["shutdown"] = "not_started";
  #startupMs: number | null = null;
  #nativeStopped = false;
  #error: FailureCode | null = null;
  #cleanupError: FailureCode | null = null;
  loaded: LoadedModel | null = null;

  constructor(private readonly input: {
    root: string;
    prepared: CompleteObservedPreparation;
    settings: WorkflowSettings;
    context: OperationMetadata;
    signal: AbortSignal;
  }) {
    const { run } = input.prepared;
    const day = run.started_at.slice(0, 10).replaceAll("-", "_");
    this.#logFilename = `llama-server_${day}_${run.run_id}_${run.attempt}.log`;
  }

  start(): Promise<BoundGeneration> {
    if (this.#lifetime !== undefined) throw new WorkflowError("STARTUP_FAILED", "startup", "llama");
    const began = performance.now();
    this.#lifetime = this.run(began);
    void this.#lifetime.catch(cause => {
      if (this.#startup !== "ready") {
        this.#startup = "failed";
        this.#startupMs = performance.now() - began;
        const error = cause instanceof WorkflowError ? cause
          : new WorkflowError(this.input.signal.aborted ? "TASK_CANCELLED" : "STARTUP_FAILED", "startup", "llama");
        this.#error = error.error.code;
        this.#open.reject(error);
      }
    });
    return this.#open.promise;
  }

  private async run(began: number) {
    const { root, prepared, settings, context, signal } = this.input;
    const output = join(root, settings.output_directory);
    const scratch = join(output, "scratch");
    const modelsFile = prepared.selected.models_file;
    const committed = await readServingPreset({ configRoot: join(root, "config"), modelsFile });
    const preset = await readServingPreset({ configRoot: join(output, "config"), modelsFile });
    if (committed.preset_sha256 !== preset.preset_sha256 || committed.native.url !== preset.native.url) {
      throw new WorkflowError("RECEIPT_INVALID", "input");
    }
    const { weights, archive } = await verifyObservedModelAssets({
      root, scratch, preset, observation: prepared.model_observation, release: prepared.llama_cpp_release,
      settings: committed.settings, signal,
    });
    const directory = join(root, settings.native_log_directory);
    const logPath = join(directory, this.#logFilename);
    try {
      mkdirSync(directory, { recursive: true });
      closeSync(openSync(logPath, "a"));
      this.#logAvailable = true;
    } catch { this.#logAvailable = false; }

    const model = { identity: prepared.selected, entry: preset.entry };
    let markers: DerivedTurnMarkers | undefined;
    await withVerifiedObservedNativeRuntime({
      archive, scratch, release: prepared.llama_cpp_release, settings: committed.settings, signal,
      use: binary => runServingTask({
        root, signal, context, limits: committed.settings,
        requestTimeoutMs: preset.request_timeout_ms + settings.http_connect_timeout_ms,
        probeMs: settings.http_connect_timeout_ms, pollMs: settings.poll_interval_ms,
        metricsMs: committed.settings.assets.metadata_timeout_ms,
        toolTimeoutMs: committed.settings.assets.tool_timeout_ms,
        program: {
          binary, weights, preset: {
            ...preset.entry,
            server: { ...preset.entry.server, ...Object.fromEntries(settings.native_quiet_flags.map(flag => [flag, null])) },
          },
          observation: prepared.model_observation, release: prepared.llama_cpp_release, origin: preset.native,
        },
        retainLifecycle: event => {
          if (event.data.phase === "stopped") this.#nativeStopped = true;
          const severity = event.data.phase === "failed" ? logSeverity.ERROR
            : event.data.phase === "serving-unavailable" ? logSeverity.WARNING : logSeverity.INFO;
          if (!this.#logAvailable || severity < logSeverity[settings.native_logging.level]) return;
          const line = `${JSON.stringify(event)}\n`;
          if (Buffer.byteLength(line) > settings.native_logging.max_event_bytes) return;
          try { appendFileSync(logPath, line, "utf8"); }
          catch { this.#logAvailable = false; }
        },
        prove: async task => {
          markers = await probeServerTurnMarkers(model, settings, task.client, task.signal);
          await proveEvaluationDecoder({
            entry: model.entry, markers, client: task.client,
            outputTokens: committed.settings.entry_proof_output_tokens, signal: task.signal,
          });
        },
        use: async task => {
          if (markers === undefined) throw new WorkflowError("MODEL_INVALID", "health", "llama");
          const loaded = LoadedModelSchema.parse({
            model_id: task.readiness.model_id, weights_path: `backend/models/${prepared.selected.filename}`,
            sha256: task.readiness.weights_sha256, pid: task.modelPin.pid,
          });
          this.loaded = loaded;
          this.#startup = "ready";
          this.#startupMs = performance.now() - began;
          const aborted = () => this.#drain.resolve();
          task.signal.addEventListener("abort", aborted, { once: true });
          if (task.signal.aborted) aborted();
          try {
            this.#open.resolve({ client: task.client, model, loaded, markers, signal: task.signal });
            await this.#drain.promise;
          } finally {
            task.signal.removeEventListener("abort", aborted);
          }
        },
      }),
    });
  }

  async close() {
    this.#drain.resolve();
    if (this.#lifetime === undefined) return false;
    try {
      await this.#lifetime;
      this.#shutdown = "stopped";
      return true;
    } catch {
      this.#shutdown = this.#nativeStopped ? "stopped" : "failed";
      if (this.#nativeStopped && this.input.signal.aborted) return true;
      if (this.#startup !== "ready") return false;
      this.#cleanupError = "SERVICE_STOP_FAILED";
      throw new WorkflowError("SERVICE_STOP_FAILED", "cleanup", "llama");
    }
  }

  outcome(): ServerOutcome {
    return ServerOutcomeSchema.parse({
      server_name: "llama-server", startup: this.#startup, startup_ms: this.#startupMs,
      shutdown: this.#shutdown, exit_code: null,
      log_filename: this.#logFilename, log_available: this.#logAvailable,
      error_code: this.#error, cleanup_error_code: this.#cleanupError,
    });
  }
}
