/** Keep one validated pipeline client inside the lifetime of the owned llama.cpp child. */
import { randomBytes, randomUUID } from "node:crypto";
import { createCloudEvent, createRootContext, type CloudEvent, type OperationMetadata } from "@idhazh/common-contracts";
import type { LlamaModelPreset, LlamaRuntimeRelease, ModelObservation } from "@idhazh/common-contracts/schemas/llama-serving";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { recordEventLine } from "@idhazh/serve-pipeline-apis/event-line";
import { ApiReadySchema } from "@idhazh/serve-pipeline-apis/startup";
import { apiOrigin, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { z } from "zod";
import { ServingBindingSchema, type ServingBinding } from "./bind-serving-client";
import { buildNativeModelCommand, verifyNativeLaunchFlags } from "./build-native-model-command";
import { createServingApp } from "./create-serving-app";
import { createServingClient } from "./create-serving-client";
import { SERVING_API_VERSION } from "./declare-serving-api";
import { SERVING_EVENT_SOURCE } from "./declare-event-source";
import { createNativeServingTransport } from "./native-transport";
import { withOwnedNativeModel, type NativeModelLifetime } from "./own-native-model";
import { readNativeServingCounters, type NativeModelOrigin } from "./read-native-model";
import { readServingReadiness } from "./read-serving-readiness";

type Limits = {
  max_request_bytes: number; max_response_bytes: number; max_native_metadata_bytes: number; body_read_timeout_ms: number;
};
type Program = {
  binary: string;
  weights: readonly string[];
  preset: LlamaModelPreset["summarizer"];
  observation: ModelObservation;
  release: LlamaRuntimeRelease;
  origin: NativeModelOrigin;
};
type ServingReading = {
  startedAt: string;
  finishedAt: string;
  counters: NonNullable<ReturnType<typeof readNativeServingCounters>>;
};
export type ServingTaskClient = {
  client: ReturnType<typeof createServingClient>;
  binding: ServingBinding;
  readiness: Awaited<ReturnType<typeof readServingReadiness>>;
  modelPin: NativeModelLifetime["pin"];
  signal: AbortSignal;
};

const Lifecycle = z.strictObject({
  phase: z.enum(["started", "ready", "stopped", "failed", "serving-unavailable"]),
  code: z.enum(["STARTUP_FAILED", "FLAG_CHECK_FAILED", "CHILD_EXITED", "CLEANUP_FAILED", "TASK_FAILED", "CANCELLED", "COUNTERS_UNAVAILABLE"]).nullable(),
  elapsed_ms: z.number().nonnegative(),
});

export async function runServingTask<T>(input: {
  root: string;
  program: Program;
  limits: Limits;
  requestTimeoutMs: number;
  preambleMs?: number | undefined;
  probeMs: number;
  pollMs: number;
  metricsMs: number;
  progressMs: number;
  toolTimeoutMs: number;
  signal: AbortSignal;
  context?: OperationMetadata | undefined;
  prove?: ((task: ServingTaskClient) => Promise<void>) | undefined;
  retainLifecycle?: ((event: CloudEvent<z.infer<typeof Lifecycle>>) => void) | undefined;
  use: (task: ServingTaskClient) => Promise<T>;
}): Promise<{ value: T; serving: ServingReading | null; startupMs: number }> {
  const { root, program, limits, signal } = input;
  const { binary, preset, observation, release, origin } = program;
  const [weights] = program.weights;
  if (weights === undefined || preset.id !== observation.model_id) {
    throw new Error("Serving requires the verified files for the admitted model");
  }
  const sources = [preset, ...preset.companion_files];
  if (sources.length !== observation.files.length || program.weights.length !== sources.length
    || sources.some((source, i) => source.repo !== observation.files[i]?.repo || source.file !== observation.files[i]?.file)) {
    throw new Error("Serving observation does not match the ordered preset files");
  }
  const host = await loadHonoSettings(root, "llama-serving");
  const preambleMs = Math.min(input.preambleMs ?? host.supervision.readiness_timeout_ms, host.supervision.readiness_timeout_ms);
  if (!Number.isSafeInteger(preambleMs) || preambleMs <= 0) throw new Error("Serving preamble must be a positive number of milliseconds");
  const endpoint = apiOrigin(host);
  if (endpoint === origin.url) throw new Error("The serving API and native model require separate loopback ports");
  const context = input.context ?? createRootContext();
  const nonce = randomUUID();
  const lease = randomBytes(32).toString("hex");
  const identity = ApiReadySchema.parse({
    event: "typescript_api_ready", nonce, pid: process.pid, port: host.port,
    group: "llama-serving", modules: ["llama-serving"], enabled: true,
  });
  const started = performance.now();
  const preamble = new AbortController();
  const startupTimer = setTimeout(
    () => preamble.abort(new Error("Llama serving readiness exceeded its configured deadline")),
    preambleMs,
  );
  const ownedSignal = AbortSignal.any([signal, preamble.signal]);
  let startupMs = 0;
  let ready = false;
  let reportedFailure = false;
  let output: { value: T } | undefined;
  let serving: ServingReading | null = null;
  const emit = (phase: z.infer<typeof Lifecycle>["phase"], code: z.infer<typeof Lifecycle>["code"] = null) => {
    if (phase === "failed") reportedFailure = true;
    const event = createCloudEvent({
      source: SERVING_EVENT_SOURCE,
      type: "llama-serving.lifecycle", context,
      data: { phase, code, elapsed_ms: performance.now() - started }, parseData: value => Lifecycle.parse(value),
    });
    console.error(recordEventLine(event));
    input.retainLifecycle?.(event);
  };
  const run = () => withOwnedNativeModel({
    task: "Llama serving", command: buildNativeModelCommand(binary, program.weights, preset, origin),
    origin, weights, alias: preset.id, signal: ownedSignal, preambleMs,
    probeMs: input.probeMs, pollMs: input.pollMs, metricsMs: input.metricsMs,
    shutdownMs: host.supervision.shutdown_timeout_ms, forceMs: host.supervision.forced_exit_timeout_ms,
    observe(event, fault) { if (event !== "ready") emit(event, fault); },
    async work(model) {
      const readiness = await readServingReadiness({
        model, observation, release, weights, timeoutMs: input.probeMs, maxBytes: limits.max_native_metadata_bytes,
      });
      const app = createApiApp({
        identity,
        create: closing => createServingApp({
          host: new URL(endpoint).host, lease, context, readiness, limits,
          signal: AbortSignal.any([closing, model.signal]),
          transport: createNativeServingTransport({
            origin, assertOwned: model.assertOwned, timeoutMs: input.requestTimeoutMs, signal: model.signal, limits,
          }),
          progressIntervalMs: input.progressMs,
        }),
      });
      const listener = await serveApiApp(host, app);
      try {
        const client = createServingClient({
          origin: endpoint, lease, timeoutMs: input.requestTimeoutMs, limits, context, signal: model.signal,
        });
        const checked = await client.readiness();
        if (checked.model_id !== readiness.model_id || checked.weights_sha256 !== readiness.weights_sha256
          || checked.preset_sha256 !== readiness.preset_sha256 || checked.runtime_build !== readiness.runtime_build) {
          throw new Error("Serving listener did not confirm the admitted model");
        }
        const binding = ServingBindingSchema.parse({
          version: SERVING_API_VERSION, lease, model_observation: observation, llama_cpp_release: release,
          model_process: model.pin, context, timeout_ms: input.requestTimeoutMs,
          limits: {
            max_request_bytes: limits.max_request_bytes, max_response_bytes: limits.max_response_bytes,
            body_read_timeout_ms: limits.body_read_timeout_ms,
          },
        });
        const task = { client, binding, readiness, modelPin: model.pin, signal: model.signal };
        await input.prove?.(task);
        model.signal.throwIfAborted();
        clearTimeout(startupTimer);
        startupMs = performance.now() - started;
        ready = true;
        emit("ready");
        output = { value: await input.use(task) };
      } finally {
        try {
          if (!model.signal.aborted && Object.hasOwn(preset.server, "--metrics")) {
            const body = await model.scrape();
            const counters = body === null ? null : readNativeServingCounters(body);
            if (counters === null) emit("serving-unavailable", "COUNTERS_UNAVAILABLE");
            else serving = { startedAt: model.startedAt, finishedAt: new Date().toISOString(), counters };
          }
        } finally {
          await listener.stop(model.signal.aborted);
        }
      }
      return 0;
    },
  });
  try {
    await verifyNativeLaunchFlags({
      binary, preset, timeoutMs: input.toolTimeoutMs, maxBytes: limits.max_native_metadata_bytes, signal: ownedSignal,
    }).catch(error => {
      emit("failed", signal.aborted ? "CANCELLED" : "FLAG_CHECK_FAILED");
      throw error;
    });
    await run();
  } catch (error) {
    if (!reportedFailure) emit("failed", signal.aborted ? "CANCELLED" : ready ? "TASK_FAILED" : "STARTUP_FAILED");
    throw error;
  } finally { clearTimeout(startupTimer); }
  if (output === undefined) throw new Error("Serving task finished without a result");
  return { ...output, serving, startupMs };
}
