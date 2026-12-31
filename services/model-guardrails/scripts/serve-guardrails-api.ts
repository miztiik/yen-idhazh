/** Start the native model-guardrails Hono application under the shared serve-pipeline-apis child lifetime. */
import { resolve } from "node:path";
import { z } from "zod";
import { LlamaRuntimeReleaseSchema, ModelObservationSchema } from "@idhazh/common-contracts/schemas/llama-serving";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { createBoundServingClient, SERVING_BINDING_ENV, ServingBindingSchema } from "@idhazh/llama-serving/binding";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { ApiHostStartupSchema, ApiReadySchema, enabledModules, PrivatePathSchema } from "@idhazh/serve-pipeline-apis/startup";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { runHttpChild } from "@idhazh/serve-pipeline-apis/child";
import type { HttpChildFailure, HttpChildFailurePolicy } from "@idhazh/serve-pipeline-apis/child-failure";
import { createGuardrailsApp } from "../src/create-guardrails-app";
import { CanaryResultsScopeSchema } from "../src/declare-canary-results-scope";
import { CanarySummaryScopeSchema } from "../src/declare-canary-exchange";
import { loadGuardrailsConfig } from "../src/load-canaries";
import { PreparedJudgeStartupSchema } from "../src/declare-prepared-judge-contracts";
import { prepareCanaryJudge } from "../src/judge-prepared-canary-shard";
import { readGuardrailsJudgeConfig } from "../src/judge-canaries";
import { guardrailsModelReading, readBoundGuardrailsModel, requirePreparedServing } from "../src/read-bound-guardrails-model";
import { readJudgeHeartbeatMs } from "../src/observe-judge-work";

const CommonGuardrailsStartup = {
  ...ApiHostStartupSchema.shape,
  group: z.literal("guardrails"),
  nonce: z.uuid(),
};
export const GuardrailsStartupSchema = z.union([z.strictObject({
  ...CommonGuardrailsStartup,
  config_root: PrivatePathSchema.default("config"),
  state_root: PrivatePathSchema.default("state"),
  read_state_roots: z.array(PrivatePathSchema).min(1).optional(),
  summary_scope: CanarySummaryScopeSchema.optional(),
  canary_results: CanaryResultsScopeSchema.optional(),
  live: z.strictObject({
    mode: z.enum(["run", "judge"]),
    config_root: PrivatePathSchema,
  }).optional(),
  planted_model: z.strictObject({
    observation: ModelObservationSchema, release: LlamaRuntimeReleaseSchema,
  }).optional(),
}), z.strictObject({
  ...CommonGuardrailsStartup,
  prepared: PreparedJudgeStartupSchema,
  serving: ServingBindingSchema,
})]);
export type GuardrailsStartup = z.infer<typeof GuardrailsStartupSchema>;

const GuardrailsStartupFailureSchema = z.strictObject({
  event: z.literal("typescript_api_startup_failed"),
  code: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
  message: z.string().min(1),
  failure: z.null().default(null),
});

class GuardrailsChildFailure extends Error implements HttpChildFailure {
  readonly code: string;
  constructor(code: string, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.code = code;
    this.name = "GuardrailsChildFailure";
  }
}

export function guardrailsFailurePolicy(): HttpChildFailurePolicy<GuardrailsChildFailure> {
  const capture = (error: unknown, cancelled = false): GuardrailsChildFailure => {
    if (error instanceof GuardrailsChildFailure) return error;
    if (cancelled) return new GuardrailsChildFailure("GUARDRAILS_CANCELLED", "Guardrails API task was cancelled", error);
    const code = error instanceof z.ZodError ? "GUARDRAILS_INVALID_INPUT" : "GUARDRAILS_API_FAILED";
    return new GuardrailsChildFailure(code, `${code}: Model guardrails API failed`, error);
  };
  return {
    create: (code, message, cause) => new GuardrailsChildFailure(code, message, cause),
    capture,
    async retainCleanup(error, close) {
      try {
        await close();
      } catch (cleanup) {
        return new GuardrailsChildFailure(
          error.code,
          error.message,
          new AggregateError([error, cleanup], "Model guardrails execution and cleanup failed"),
        );
      }
      return error;
    },
    startup(error, kind) {
      const code = error instanceof GuardrailsChildFailure ? error.code : `${kind}_STARTUP_FAILED`;
      const retained = new GuardrailsChildFailure(code, "HTTP child operation did not complete", error);
      return {
        error: retained,
        packet: GuardrailsStartupFailureSchema.parse({
          event: `${kind.toLowerCase()}_startup_failed`,
          code,
          message: `${code}: HTTP child operation did not complete`,
          failure: null,
        }),
      };
    },
    describe: error => ({ code: capture(error).code }),
  };
}

export function runGuardrailsApiServer() {
  const failure = guardrailsFailurePolicy();
  return runHttpChild("TYPESCRIPT_API", failure, message => {
    const startup = GuardrailsStartupSchema.parse(message);
    return {
      shutdownTimeoutMs: startup.server.supervision.shutdown_timeout_ms,
      start: async signal => {
        const root = process.cwd();
        const config = await loadGuardrailsConfig(resolve(root, "prepared" in startup ? "config" : startup.config_root));
        const binding = { root, signal, context: startup.run.context };
        // A run summarizes with the model the serving root points at; a judge with its declared model.
        const live = "live" in startup && startup.live !== undefined ? await readBoundGuardrailsModel({
          root, configRoot: resolve(root, startup.live.config_root),
          modelsFile: startup.live.mode === "run" ? undefined : (await readGuardrailsJudgeConfig(config.configRoot)).models_file,
          summarizerReasoning: startup.live.mode === "run" ? config.summarizerReasoning : undefined,
          binding,
        }) : undefined;
        const planted = "planted_model" in startup && startup.planted_model !== undefined && startup.canary_results !== undefined
          ? {
              runtime: guardrailsModelReading(
                await readServingPreset({ configRoot: config.configRoot, modelsFile: config.modelsFile }),
                startup.planted_model.observation, config.summarizerReasoning,
              ),
              build: startup.planted_model.release.build,
            } : undefined;
        const inputs = "prepared" in startup
          ? { config, prepared: await prepareCanaryJudge({
              root, startup: startup.prepared, canaries: config.knownCanaries,
              complete: (await requirePreparedServing(root, startup.prepared.model, createBoundServingClient({
                ...binding, env: { [SERVING_BINDING_ENV]: JSON.stringify(startup.serving) },
              }))).complete,
            }) }
          : {
              config: { ...config, llamaCppBuild: live?.build ?? planted?.build ?? config.llamaCppBuild },
              stateRoot: resolve(root, startup.state_root),
              ...(live === undefined ? {} : {
                client: live.client, ...(startup.live?.mode === "run" ? { runtime: live.runtime } : { judgeRuntime: live.runtime }),
              }),
              ...(planted === undefined ? {} : { runtime: planted.runtime }),
              ...(startup.read_state_roots === undefined ? {} : {
                readStateRoots: startup.read_state_roots.map(rel => resolve(root, rel)),
              }),
              ...(!startup.summary_scope ? {} : {
                summaryScope: {
                  ...startup.summary_scope,
                  ...(startup.summary_scope.handoff_root === undefined ? {} : {
                    handoff_root: resolve(root, startup.summary_scope.handoff_root),
                  }),
                },
              }),
              ...(!startup.canary_results ? {} : {
                canaryResults: {
                  attempt: startup.canary_results.attempt,
                  git_sha: startup.canary_results.git_sha,
                  pipeline_name: startup.canary_results.pipeline_name,
                  task_name: startup.canary_results.task_name,
                  plannerRoot: resolve(root, startup.canary_results.planner_root),
                  workerItemsRoot: resolve(root, startup.canary_results.worker_items_root),
                  workerCapturesRoot: resolve(root, startup.canary_results.worker_captures_root),
                },
              }),
              judgeDiagnostics: {
                heartbeatMs: await readJudgeHeartbeatMs(config.configRoot),
                emit: writeEventLine,
              },
            };
        const identity = ApiReadySchema.parse({
          event: "typescript_api_ready",
          nonce: startup.nonce,
          pid: process.pid,
          port: startup.server.port,
          group: "guardrails",
          modules: enabledModules("guardrails"),
          enabled: true,
        });
        signal.throwIfAborted();
        const server = await serveApiApp(startup.server, createApiApp({
          identity,
          create: () => createGuardrailsApp(inputs),
        }));
        return { server, ready: { ...identity, port: server.port } };
      },
    };
  });
}

if (import.meta.main) {
  try {
    await runGuardrailsApiServer();
  } catch {
    process.exitCode = 2;
  }
}
