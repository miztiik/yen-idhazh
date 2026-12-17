/** How does the caller supervise standalone faithfulness-scorer and capture its health and server evidence? */
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { createChildContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { z } from "zod";
import { callLocalJsonApi } from "./call-local-http";
import type { ResponseTraceObservation } from "./call-local-http";
import {
  DEFAULT_FAITHFULNESS_ASSETS_PATH,
  DEFAULT_FAITHFULNESS_SETTINGS_PATH,
  EVALUATE_FAITHFULNESS_PATH,
  EvaluateFaithfulnessResultSchema,
  FAITHFULNESS_HEALTH_PATH,
  FAITHFULNESS_LEASE_HEADER,
  FaithfulnessEvaluatorBindingSchema,
  FaithfulnessHealthSchema,
} from "./contracts/faithfulness-wire.schema";
import type {
  EvaluateFaithfulnessRequest,
  EvaluateFaithfulnessResult,
  FaithfulnessCallerSettings,
  FaithfulnessEvaluatorBinding,
  FaithfulnessHealth,
} from "./contracts/faithfulness-wire.schema";
import {
  FaithfulnessScorerEvidenceSchema,
  HonoServerOutcomeSchema,
  ServerOutcomeSchema,
  WorkflowError,
} from "./contracts/summary-eval-artifacts.schema";
import type {
  FaithfulnessScorerEvidence,
  HonoServerOutcome,
  PipelineError,
  RunIdentity,
} from "./contracts/summary-eval-artifacts.schema";
import type { WorkflowSettings } from "./contracts/workflow-settings.schema";

export type FaithfulnessSupervisorFn = <T>(input: {
  root: string;
  directory: string;
  run?: {
    run_id: string;
    attempt: number;
    started_at: string;
    context: OperationMetadata;
  } | undefined;
  settingsPath?: string | undefined;
  assetsPath?: string | undefined;
  signal?: AbortSignal | undefined;
  request: (binding: FaithfulnessEvaluatorBinding, signal: AbortSignal) => Promise<T>;
}) => Promise<T>;

const SuperviseModuleSchema = z.object({
  superviseFaithfulnessScorer: z.custom<FaithfulnessSupervisorFn>(v => typeof v === "function"),
});

async function loadDefaultFaithfulnessSupervisor(root: string): Promise<FaithfulnessSupervisorFn> {
  const moduleUrl = pathToFileURL(
    join(root, "services", "faithfulness-scorer", "src", "supervise-faithfulness-scorer.ts"),
  ).href;
  const loaded: unknown = await import(moduleUrl);
  return SuperviseModuleSchema.parse(loaded).superviseFaithfulnessScorer;
}

export interface FaithfulnessSessionResult {
  readonly evidence: FaithfulnessScorerEvidence;
  readonly honoServer: HonoServerOutcome | null;
}

export async function withSupervisedFaithfulnessScorer(input: {
  root: string;
  logDirectoryRelative: string;
  run: RunIdentity;
  phaseOperation: OperationMetadata;
  callerSettings: FaithfulnessCallerSettings;
  workflowSettings: WorkflowSettings;
  signal?: AbortSignal | undefined;
  superviseOverride?: FaithfulnessSupervisorFn | undefined;
  onReady?: ((snapshot: FaithfulnessScorerEvidence) => void) | undefined;
  evaluate: (
    callFaithfulness: (
      request: EvaluateFaithfulnessRequest,
      observeTrace?: ((obs: ResponseTraceObservation) => void) | undefined,
    ) => Promise<{ status: number; result: EvaluateFaithfulnessResult }>,
  ) => Promise<void>;
}): Promise<FaithfulnessSessionResult> {
  const startedAtMs = performance.now();
  const launchOperation = createChildContext(input.phaseOperation);
  let observedBinding = null as FaithfulnessEvaluatorBinding | null;
  let observedHealth = null as FaithfulnessHealth | null;
  let startupState = "not_started" as "not_started" | "ready" | "failed";
  let startupMs = null as number | null;
  let shutdownState = "not_started" as "not_started" | "stopped" | "forced" | "failed";
  let exitCode = null as number | null;
  let logFilename = null as string | null;
  let logAvailable = false;
  let outcomeErrorCode = null as string | null;
  let cleanupErrorCode = null as string | null;
  let honoServer = null as HonoServerOutcome | null;
  const apiErrors: PipelineError[] = [];

  try {
    const supervise = input.superviseOverride ?? await loadDefaultFaithfulnessSupervisor(input.root);
    await supervise({
      root: input.root,
      directory: input.logDirectoryRelative,
      run: {
        run_id: input.run.run_id,
        attempt: input.run.attempt,
        started_at: input.run.started_at,
        context: launchOperation,
      },
      settingsPath: DEFAULT_FAITHFULNESS_SETTINGS_PATH,
      assetsPath: DEFAULT_FAITHFULNESS_ASSETS_PATH,
      signal: input.signal,
      async request(rawBinding, sessionSignal) {
        const binding = FaithfulnessEvaluatorBindingSchema.parse(rawBinding);
        observedBinding = binding;

        const healthCheck = await callLocalJsonApi({
          method: "GET",
          url: `${binding.origin}${FAITHFULNESS_HEALTH_PATH}`,
          schema: FaithfulnessHealthSchema,
          timeoutMs: input.workflowSettings.http_connect_timeout_ms,
          maxResponseBytes: binding.max_request_bytes,
          service: "faithfulness-scorer",
          phase: "health",
          headers: { [FAITHFULNESS_LEASE_HEADER]: binding.lease },
          operationMetadata: createChildContext(input.phaseOperation),
          signal: sessionSignal,
        });
        const health = healthCheck.data;
        if (
          healthCheck.status !== 200
          || health.status !== "ready"
          || health.pid !== binding.pid
          || health.service_instance_id !== binding.service_instance_id
          || health.model === null
          || !isDeepStrictEqual(health.model, binding.model)
          || health.model.checkpoint !== input.callerSettings.checkpoint
          || health.model.conversion !== input.callerSettings.conversion
          || health.model.foundation !== input.callerSettings.foundation
        ) {
          throw new WorkflowError("STARTUP_IDENTITY_MISMATCH", "health", "faithfulness-scorer", healthCheck.status);
        }
        observedHealth = health;
        startupState = "ready";
        startupMs = performance.now() - startedAtMs;
        input.onReady?.(FaithfulnessScorerEvidenceSchema.parse({
          scorer: "faithfulness-scorer",
          origin: binding.origin,
          pid: health.pid,
          service_instance_id: health.service_instance_id,
          health,
          outcome: ServerOutcomeSchema.parse({
            server_name: "hono-server",
            startup: "ready",
            startup_ms: startupMs,
            shutdown: "not_started",
            exit_code: null,
            log_filename: null,
            log_available: false,
          }),
          errors: [],
        }));

        await input.evaluate(async (requestPayload, observeTrace) => {
          const encoded = Buffer.from(JSON.stringify(requestPayload), "utf8");
          if (encoded.byteLength > binding.max_request_bytes) {
            throw new WorkflowError("INPUT_TOO_LARGE", "evaluation", "faithfulness-scorer");
          }
          const callOperation = createChildContext(input.phaseOperation);
          const { status, data } = await callLocalJsonApi({
            method: "POST",
            url: `${binding.origin}${EVALUATE_FAITHFULNESS_PATH}`,
            schema: EvaluateFaithfulnessResultSchema,
            timeoutMs:
              input.callerSettings.queue.wait_timeout_ms
              + binding.request_timeout_ms
              + input.workflowSettings.http_connect_timeout_ms,
            maxResponseBytes: input.workflowSettings.max_response_bytes,
            service: "faithfulness-scorer",
            phase: "evaluation",
            bodyBytes: encoded,
            headers: { [FAITHFULNESS_LEASE_HEADER]: binding.lease },
            operationMetadata: callOperation,
            signal: sessionSignal,
            observeTrace,
          });
          if (
            data.request_id !== requestPayload.request_id
            || data.correlation_id !== requestPayload.correlation_id
            || data.service_instance_id !== binding.service_instance_id
            || data.pid !== binding.pid
            || (data.model !== null && !isDeepStrictEqual(data.model, binding.model))
          ) {
            throw new WorkflowError("RECEIPT_INVALID", "evaluation", "faithfulness-scorer", status);
          }
          return { status, result: data };
        });
      },
    });
    if (startupState === "ready") {
      shutdownState = "stopped";
      exitCode = 0;
    }
  } catch (error) {
    startupMs ??= performance.now() - startedAtMs;
    if (startupState !== "ready") {
      startupState = "failed";
    } else {
      shutdownState = "failed";
      cleanupErrorCode = "SERVICE_STOP_FAILED";
    }
    if (error instanceof WorkflowError) {
      outcomeErrorCode = error.error.code;
      apiErrors.push(error.error);
    } else if (input.signal?.aborted) {
      outcomeErrorCode = "TASK_CANCELLED";
      apiErrors.push(new WorkflowError("TASK_CANCELLED", startupState === "ready" ? "cleanup" : "startup", "faithfulness-scorer").error);
    } else {
      const source = error instanceof Error && "code" in error && typeof error.code === "string"
        && /^[A-Z][A-Z0-9_]{0,127}$/.test(error.code)
        ? error.code
        : null;
      const code = startupState === "ready" ? "SERVICE_STOP_FAILED" : "STARTUP_FAILED";
      outcomeErrorCode = code;
      apiErrors.push(
        new WorkflowError(code, startupState === "ready" ? "cleanup" : "startup", "faithfulness-scorer", null, source).error,
      );
    }
  }

  try {
    const evidenceFile = Bun.file(
      join(input.root, input.logDirectoryRelative, "hono-server-faithfulness-scorer.json"),
    );
    if (await evidenceFile.exists() && evidenceFile.size <= input.workflowSettings.max_response_bytes) {
      const rawServer: unknown = await evidenceFile.json();
      const parsedServer = HonoServerOutcomeSchema.safeParse(rawServer);
      if (parsedServer.success) {
        honoServer = parsedServer.data;
        startupState = honoServer.startup === "ready" && observedHealth?.status === "ready"
          ? "ready"
          : honoServer.startup === "not_started"
          ? startupState
          : "failed";
        startupMs = honoServer.startup_ms ?? startupMs;
        shutdownState = honoServer.shutdown;
        exitCode = honoServer.exit_code;
        logFilename = honoServer.log_filename;
        logAvailable = honoServer.log_available;
        outcomeErrorCode ??= honoServer.error_code;
        cleanupErrorCode ??= honoServer.cleanup_error_code;
      }
    }
  } catch {
    // Keep in-memory lifecycle observations if optional Hono evidence file was not written.
  }

  const evidence = FaithfulnessScorerEvidenceSchema.parse({
    scorer: "faithfulness-scorer",
    origin: observedBinding?.origin ?? null,
    pid: observedHealth?.pid ?? observedBinding?.pid ?? null,
    service_instance_id: observedHealth?.service_instance_id ?? observedBinding?.service_instance_id ?? null,
    health: observedHealth,
    outcome: ServerOutcomeSchema.parse({
      server_name: "hono-server",
      startup: startupState,
      startup_ms: startupMs,
      shutdown: shutdownState,
      exit_code: exitCode,
      log_filename: logFilename,
      log_available: logAvailable,
      error_code: outcomeErrorCode,
      cleanup_error_code: cleanupErrorCode,
    }),
    errors: apiErrors,
  });

  return { evidence, honoServer };
}
