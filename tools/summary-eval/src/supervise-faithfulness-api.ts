/** How does the caller supervise standalone faithfulness-scorer and capture its health and server evidence? */
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { createChildContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { createCurrentServerEvidenceSchema, serverEvidenceFilename } from "@idhazh/serve-pipeline-apis/evidence";
import { z } from "zod";
import { callLocalJsonApi } from "./call-local-http";
import {
  DEFAULT_FAITHFULNESS_ASSETS_PATH,
  DEFAULT_FAITHFULNESS_SETTINGS_PATH,
  EVALUATE_FAITHFULNESS_PATH,
  EvaluateFaithfulnessResultSchema,
  FAITHFULNESS_ERROR_POLICIES,
  FAITHFULNESS_HEALTH_PATH,
  FAITHFULNESS_LEASE_HEADER,
  FaithfulnessEvaluatorBindingSchema,
  FaithfulnessHealthSchema,
  FaithfulnessRefusalSchema,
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
import { readJsonArtifact } from "./write-atomic-result";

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
const NativeServerEvidence = createCurrentServerEvidenceSchema(z.never());
const EvaluationReply = z.union([EvaluateFaithfulnessResultSchema, FaithfulnessRefusalSchema]);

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
  prepare?: (() => Promise<void>) | undefined;
  superviseOverride?: FaithfulnessSupervisorFn | undefined;
  onReady?: ((snapshot: FaithfulnessScorerEvidence) => void) | undefined;
  evaluate: (
    callFaithfulness: (
      request: EvaluateFaithfulnessRequest,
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
  let supervisionAttempted = false;
  const apiErrors: PipelineError[] = [];

  try {
    if (input.prepare !== undefined) {
      try {
        await input.prepare();
      } catch {
        throw new WorkflowError(
          input.signal?.aborted ? "TASK_CANCELLED" : "ASSET_FAILED", "preparation", "faithfulness-scorer",
        );
      }
    }
    const supervise = input.superviseOverride ?? await loadDefaultFaithfulnessSupervisor(input.root);
    supervisionAttempted = true;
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
          responseTrace: "required",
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

        await input.evaluate(async requestPayload => {
          const encoded = Buffer.from(JSON.stringify(requestPayload), "utf8");
          if (encoded.byteLength > binding.max_request_bytes) {
            throw new WorkflowError("INPUT_TOO_LARGE", "evaluation", "faithfulness-scorer");
          }
          const callOperation = createChildContext(input.phaseOperation);
          const { status, data } = await callLocalJsonApi({
            method: "POST",
            url: `${binding.origin}${EVALUATE_FAITHFULNESS_PATH}`,
            schema: EvaluationReply,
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
            responseTrace: "required",
            signal: sessionSignal,
          });
          if (data.status === "refused") {
            throw new WorkflowError("EVALUATION_FAILED", "evaluation", "faithfulness-scorer", status, data.code);
          }
          const nativeCode = data.errors[0]?.code;
          if (
            data.service_instance_id !== binding.service_instance_id
            || data.pid !== binding.pid
            || (data.model !== null && !isDeepStrictEqual(data.model, binding.model))
            || status !== (nativeCode === undefined ? 200 : FAITHFULNESS_ERROR_POLICIES[nativeCode].httpStatus ?? 500)
          ) {
            throw new WorkflowError("RECEIPT_INVALID", "evaluation", "faithfulness-scorer", status);
          }
          if (data.request_id === null && data.correlation_id === null && data.status === "failed") {
            throw new WorkflowError("EVALUATION_FAILED", "evaluation", "faithfulness-scorer", status, nativeCode);
          }
          if (data.request_id !== requestPayload.request_id || data.correlation_id !== requestPayload.correlation_id) {
            throw new WorkflowError("RECEIPT_INVALID", "evaluation", "faithfulness-scorer", status);
          }
          const controls = data.effective_settings;
          if (controls !== null && (
            controls.chunk_words !== (requestPayload.chunk_words ?? input.callerSettings.scoring.chunk_words)
            || controls.chunk_overlap_words !== (requestPayload.chunk_overlap_words ?? input.callerSettings.scoring.chunk_overlap_words)
            || controls.hhem_full !== (requestPayload.hhem_full ?? input.callerSettings.response.hhem_full)
            || controls.include_window_details !== (requestPayload.include_window_details ?? input.callerSettings.response.include_window_details)
          )) {
            throw new WorkflowError("RECEIPT_INVALID", "evaluation", "faithfulness-scorer", status);
          }
          return { status, result: data };
        });
      },
    });
  } catch (error) {
    startupMs ??= performance.now() - startedAtMs;
    if (supervisionAttempted && startupState !== "ready") {
      startupState = "failed";
    } else if (startupState === "ready") {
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

  if (supervisionAttempted) {
    try {
      const { value: native } = readJsonArtifact(
        join(input.root, input.logDirectoryRelative, serverEvidenceFilename("faithfulness-scorer")),
        input.workflowSettings.max_response_bytes,
        NativeServerEvidence,
        "cleanup",
      );
      if (native.group !== "faithfulness-scorer" || native.run_id !== input.run.run_id
        || native.attempt !== input.run.attempt || native.started_at !== input.run.started_at
        || (observedBinding !== null && (native.pid !== observedBinding.pid
          || native.identity?.nonce !== observedBinding.service_instance_id))) {
        throw new WorkflowError("RECEIPT_INVALID", "cleanup", "faithfulness-scorer");
      }
      const { run_id: _run, attempt: _attempt, started_at: _start, reported_profiles: _profiles, ...outcome } = native;
      honoServer = HonoServerOutcomeSchema.parse(outcome);
      startupState = honoServer.startup === "ready" && observedHealth?.status !== "ready"
        ? "failed"
        : honoServer.startup;
      startupMs = honoServer.startup_ms;
      shutdownState = honoServer.shutdown;
      exitCode = honoServer.exit_code;
      logFilename = honoServer.log_filename;
      logAvailable = honoServer.log_available;
      outcomeErrorCode ??= honoServer.error_code;
      cleanupErrorCode ??= honoServer.cleanup_error_code;
    } catch {
      if (startupState === "ready") {
        shutdownState = "failed";
        cleanupErrorCode ??= "EVENT_STREAM_FAILED";
        apiErrors.push(new WorkflowError("EVENT_STREAM_FAILED", "cleanup", "faithfulness-scorer").error);
      }
    }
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
