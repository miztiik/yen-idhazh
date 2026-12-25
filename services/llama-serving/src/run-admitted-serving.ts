/** Start the shared serving task only from the files already admitted for this invocation. */
import { join } from "node:path";
import { createRootContext, type OperationMetadata } from "@idhazh/common-contracts";
import { LlamaModelPresetSchema, type LlamaModelPreset, type LlamaRuntimeRelease, type ModelObservation } from "@idhazh/common-contracts/schemas/llama-serving";
import { readServingPreset } from "./load-serving-settings";
import { SERVING_JOB_SCRATCH, verifyObservedModelAssets, withVerifiedObservedNativeRuntime } from "./prepare-native-assets";
import { proveModelEntry } from "./prove-model-entry";
import { runServingTask, type ServingTaskClient } from "./run-serving-task";

export type { ServingTaskClient } from "./run-serving-task";

type Preset = LlamaModelPreset["summarizer"];
type ServingOptions = Pick<Parameters<typeof runServingTask>[0], "preambleMs" | "retainLifecycle">;

async function proveRuntime(task: ServingTaskClient, entry: Preset, outputTokens: number) {
  const chat_template_kwargs = { ...entry.chat_template_kwargs, enable_thinking: false };
  await proveModelEntry({
    requiredFields: ["answer"],
    outputTokens,
    async complete(probe) {
      const messages = [{ role: "user" as const, content: probe.instruction }];
      const template = await task.client.render({ messages, chat_template_kwargs, add_generation_prompt: true });
      if (!template.prompt.includes(probe.instruction)) throw new Error("The live template did not keep the probe's user turn");
      const reply = await task.client.complete({
        model: entry.id, messages, chat_template_kwargs, max_tokens: probe.outputTokens,
        response_format: { type: "json_schema", json_schema: { name: "proof", strict: true, schema: probe.schema } },
      });
      return {
        content: reply.choices[0]?.message.content ?? null,
        finishReason: reply.choices[0]?.finish_reason ?? null,
      };
    },
  });
}

export async function runAdmittedServing<T>(input: ServingOptions & {
  root: string;
  configRoot: string;
  modelsFile?: string | undefined;
  scratch?: string | undefined;
  observation: ModelObservation;
  release: LlamaRuntimeRelease;
  signal: AbortSignal;
  context?: OperationMetadata | undefined;
  server?: Preset["server"] | undefined;
  probeMs?: number | undefined;
  pollMs?: number | undefined;
  prove?: ((task: ServingTaskClient) => Promise<void>) | undefined;
  use: (task: ServingTaskClient) => Promise<T>;
}) {
  const { root, configRoot, modelsFile, observation, release, signal } = input;
  const context = input.context ?? createRootContext();
  const scratch = input.scratch ?? join(root, SERVING_JOB_SCRATCH);
  const preset = await readServingPreset({ configRoot, modelsFile, authorityRoot: join(root, "config") });
  const { settings } = preset;
  const entry = input.server === undefined ? preset.entry
    : LlamaModelPresetSchema.shape.summarizer.parse({ ...preset.entry, server: input.server });
  const assets = await verifyObservedModelAssets({ root, scratch, preset, observation, release, settings, signal, context });
  return withVerifiedObservedNativeRuntime({
    archive: assets.archive, scratch, release, settings, signal,
    use: binary => runServingTask({
      root, signal, context, limits: settings, preambleMs: input.preambleMs,
      requestTimeoutMs: preset.request_timeout_ms,
      probeMs: input.probeMs ?? settings.native_probe_timeout_ms,
      pollMs: input.pollMs ?? settings.native_poll_interval_ms,
      metricsMs: settings.native_metrics_timeout_ms, progressMs: settings.completion_progress_interval_ms,
      toolTimeoutMs: settings.assets.tool_timeout_ms,
      program: { binary, weights: assets.weights, preset: entry, observation, release, origin: preset.native },
      retainLifecycle: input.retainLifecycle,
      prove: input.prove ?? (task => proveRuntime(task, entry, settings.entry_proof_output_tokens)),
      use: input.use,
    }),
  });
}
