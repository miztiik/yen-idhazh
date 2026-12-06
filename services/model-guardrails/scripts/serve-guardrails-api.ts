/** Start the native model-guardrails Hono application under the shared serve-pipeline-apis child lifetime. */
import { resolve } from "node:path";
import { z } from "zod";
import { ApiHostStartupSchema, ApiReadySchema, enabledModules, PrivatePathSchema } from "@idhazh/serve-pipeline-apis/startup";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { runHttpChild } from "@idhazh/serve-pipeline-apis/child";
import type { HttpChildFailure, HttpChildFailurePolicy } from "@idhazh/serve-pipeline-apis/child-failure";
import { createCalibrationRequestCapture } from "../src/capture-calibration-request";
import { createGuardrailsApp } from "../src/create-guardrails-app";
import { loadGuardrailsConfig } from "../src/load-canaries";
import { PreparedJudgeStartupSchema } from "../src/declare-prepared-judge-contracts";
import { prepareCanaryJudge } from "../src/judge-prepared-canary-shard";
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
  judge_diagnostics: z.strictObject({ private_calibration_capture: z.boolean() }).optional(),
}), z.strictObject({
  ...CommonGuardrailsStartup,
  prepared: PreparedJudgeStartupSchema,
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
        const inputs = "prepared" in startup
          ? { config, prepared: await prepareCanaryJudge({ root, startup: startup.prepared, canaries: config.canaries }) }
          : {
              config, stateRoot: resolve(root, startup.state_root),
              ...(startup.read_state_roots === undefined ? {} : {
                readStateRoots: startup.read_state_roots.map(rel => resolve(root, rel)),
              }),
              ...(startup.judge_diagnostics === undefined ? {} : {
                judgeDiagnostics: {
                  heartbeatMs: await readJudgeHeartbeatMs(config.configRoot),
                  emit: (event: unknown) => process.stderr.write(`${JSON.stringify(event)}\n`),
                },
              }),
              ...(startup.judge_diagnostics?.private_calibration_capture !== true ? {} : {
                captureCalibrationRequest: createCalibrationRequestCapture(root, config.configRoot),
              }),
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
