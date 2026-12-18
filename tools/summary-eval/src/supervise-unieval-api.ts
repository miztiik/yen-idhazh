/** How does the caller start, verify health for, and cleanly stop the standalone Python UniEval loopback API? */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { createChildContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { callLocalJsonApi } from "./call-local-http";
import { assertPortUnbound, linuxProcessOwnsPort } from "./check-owned-listener";
import {
  ServerOutcomeSchema,
  UnievalScorerEvidenceSchema,
  WorkflowError,
} from "./contracts/summary-eval-artifacts.schema";
import type { PipelineError, RunIdentity, UnievalScorerEvidence } from "./contracts/summary-eval-artifacts.schema";
import {
  isValidUnievalWork,
  SUMMARY_EVALUATOR_HEALTH_PATH,
  SummaryEvaluatorApiHealthSchema,
  SummaryEvaluatorServerEventSchema,
  UNIEVAL_EVALUATE_PATH,
  UNIEVAL_ERROR_POLICIES,
  UnievalResultSchema,
} from "./contracts/unieval-wire.schema";
import type {
  LoadedUnievalCallerSettings,
  SummaryEvaluatorApiHealth,
  UnievalRequest,
  UnievalResult,
} from "./contracts/unieval-wire.schema";
import type { WorkflowSettings } from "./contracts/workflow-settings.schema";

export interface UnievalCommandSpec {
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd?: string;
  readonly env?: Record<string, string | undefined>;
}

export function resolveDefaultUnievalCommand(
  root: string,
  logDirectoryRelative: string,
  run: RunIdentity,
): UnievalCommandSpec {
  const projectDir = join(root, "services", "summary_evaluator");
  const pythonExecutable = execFileSync(
    "uv",
    ["run", "--project", projectDir, "--no-sync", "python", "-c", "import sys; print(sys.executable)"],
    { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
  if (!pythonExecutable) {
    throw new Error("Could not resolve Python executable for services/summary_evaluator");
  }
  return {
    executable: pythonExecutable,
    args: [
      "-m",
      "summary_evaluator",
      "--root",
      root,
      "--routes",
      "unieval",
      "--log-directory",
      logDirectoryRelative,
      "--run-id",
      run.run_id,
      "--attempt",
      String(run.attempt),
    ],
    cwd: root,
  };
}

function attachValidatedStderrDrain(
  stream: NodeJS.ReadableStream,
  maxEventBytes: number,
  onInvalidLine: () => void,
): Promise<void> {
  return new Promise(resolveDrain => {
    let pending = Buffer.alloc(0);
    stream.on("data", (chunk: Buffer | Uint8Array) => {
      pending = Buffer.concat([pending, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      let newlineIdx: number;
      while ((newlineIdx = pending.indexOf("\n")) !== -1) {
        const lineBytes = pending.subarray(0, newlineIdx + 1);
        pending = pending.subarray(newlineIdx + 1);
        if (lineBytes.byteLength > maxEventBytes) {
          onInvalidLine();
          continue;
        }
        try {
          const parsed: unknown = JSON.parse(lineBytes.toString("utf8"));
          if (!SummaryEvaluatorServerEventSchema.safeParse(parsed).success) {
            onInvalidLine();
          }
        } catch {
          onInvalidLine();
        }
      }
      if (pending.byteLength > maxEventBytes) {
        onInvalidLine();
        pending = Buffer.alloc(0);
      }
    });
    stream.once("end", () => {
      if (pending.byteLength > 0) onInvalidLine();
      resolveDrain();
    });
    stream.once("error", () => resolveDrain());
  });
}

export async function withSupervisedUnievalScorer(input: {
  root: string;
  logDirectoryRelative: string;
  run: RunIdentity;
  phaseOperation: OperationMetadata;
  unievalSettings: LoadedUnievalCallerSettings;
  workflowSettings: WorkflowSettings;
  signal?: AbortSignal | undefined;
  prepare?: (() => Promise<void>) | undefined;
  commandOverride?: UnievalCommandSpec | undefined;
  onReady?: ((snapshot: UnievalScorerEvidence) => void) | undefined;
  evaluate: (
    callUnieval: (
      request: UnievalRequest,
    ) => Promise<{ status: number; result: UnievalResult }>,
  ) => Promise<void>;
}): Promise<UnievalScorerEvidence> {
  const { listener } = input.unievalSettings.api;
  const formattedHost = listener.host === "::1" ? "[::1]" : listener.host;
  const origin = `http://${formattedHost}:${listener.port}`;
  const responseTrace = input.unievalSettings.api.propagate_trace_context ? "required" : "absent";
  let startedAtMs = performance.now();

  let child: ChildProcess | null = null;
  let exitedPromise: Promise<{ code: number | null; signal: NodeJS.Signals | null }> | null = null;
  let stderrDrainPromise: Promise<void> = Promise.resolve();
  let exitObserved = false;
  let exitCode: number | null = null;
  let exitSignal: NodeJS.Signals | null = null;
  let invalidStderrObserved = false;

  let observedPid: number | null = null;
  let observedInstanceId: string | null = null;
  let observedHealth: SummaryEvaluatorApiHealth | null = null;
  let startupState: "not_started" | "ready" | "failed" = "not_started";
  let startupMs: number | null = null;
  let shutdownState: "not_started" | "stopped" | "forced" | "failed" = "not_started";
  let logFilename: string | null = null;
  let logAvailable = false;
  let outcomeErrorCode: string | null = null;
  let cleanupErrorCode: string | null = null;
  const apiErrors: PipelineError[] = [];

  async function waitExitWithin(timeoutMs: number): Promise<boolean> {
    if (exitedPromise === null) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (input.prepare !== undefined) {
        try {
          await input.prepare();
        } catch {
          throw new WorkflowError(
            input.signal?.aborted ? "TASK_CANCELLED" : "ASSET_FAILED", "preparation", "unieval",
          );
        }
      }
      startedAtMs = performance.now();
      return await Promise.race([
        exitedPromise.then(() => true),
        new Promise<false>(resolveTimeout => {
          timer = setTimeout(() => resolveTimeout(false), timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  try {
    await assertPortUnbound(listener.host, listener.port);
    const spec = input.commandOverride
      ?? resolveDefaultUnievalCommand(input.root, input.logDirectoryRelative, input.run);
    const proc = spawn(spec.executable, [...spec.args], {
      cwd: spec.cwd ?? input.root,
      env: spec.env ? { ...process.env, ...spec.env } : process.env,
      stdio: ["ignore", "ignore", "pipe"],
      detached: process.platform !== "win32",
    });
    exitedPromise = new Promise(resolveExit => {
      proc.once("exit", (code, sig) => {
        exitObserved = true;
        exitCode = code;
        exitSignal = sig;
        resolveExit({ code, signal: sig });
      });
      proc.once("error", () => {
        exitObserved = true;
        resolveExit({ code: null, signal: null });
      });
    });
    if (proc.pid === undefined || proc.stderr === null) {
      throw new WorkflowError("STARTUP_FAILED", "startup", "unieval");
    }
    child = proc;
    observedPid = proc.pid;
    stderrDrainPromise = attachValidatedStderrDrain(
      proc.stderr,
      input.unievalSettings.api.logging.max_event_bytes,
      () => { invalidStderrObserved = true; },
    );
    const deadline = startedAtMs + input.unievalSettings.worker.startup_timeout_ms;
    while (performance.now() < deadline) {
      input.signal?.throwIfAborted();
      if (exitObserved) {
        throw new WorkflowError("CHILD_EXITED", "startup", "unieval");
      }
      try {
        const remainingMs = Math.max(1, deadline - performance.now());
        const healthReply = await callLocalJsonApi({
          method: "GET",
          url: `${origin}${SUMMARY_EVALUATOR_HEALTH_PATH}`,
          schema: SummaryEvaluatorApiHealthSchema,
          timeoutMs: Math.min(remainingMs, input.workflowSettings.http_connect_timeout_ms),
          maxResponseBytes: input.workflowSettings.max_response_bytes,
          service: "unieval",
          phase: "health",
          operationMetadata: createChildContext(input.phaseOperation),
          responseTrace,
          signal: input.signal,
        });
        const health = healthReply.data;
        if (observedInstanceId === null) {
          observedInstanceId = health.service_instance_id;
        } else if (health.service_instance_id !== observedInstanceId) {
          throw new WorkflowError("STARTUP_IDENTITY_MISMATCH", "health", "unieval", healthReply.status);
        }
        logFilename = health.log_file;
        logAvailable = health.log_available;
        if (
          health.enabled_routes.length !== 1
          || health.enabled_routes[0] !== "unieval"
          || (health.unieval.status === "ready" && health.unieval.service_instance_id !== observedInstanceId)
        ) {
          throw new WorkflowError("STARTUP_IDENTITY_MISMATCH", "health", "unieval", healthReply.status);
        }
        observedHealth = health;
        if (healthReply.status === 200 && health.status === "ready" && health.unieval.status === "ready") {
          const model = health.unieval.model;
          const worker = health.unieval.worker;
          if (
            model === null
            || worker === null
            || worker.pid === observedPid
            || (process.platform === "linux" && !linuxProcessOwnsPort(
              observedPid, listener.port, input.workflowSettings.native_max_metadata_bytes, "unieval",
            ))
            || model.reference !== input.unievalSettings.assets.model.reference
            || model.loaded_revision !== input.unievalSettings.assets.model.revision
            || model.reference_code_revision !== input.unievalSettings.assets.reference_code_revision
          ) {
            throw new WorkflowError("STARTUP_IDENTITY_MISMATCH", "health", "unieval", healthReply.status);
          }
          startupState = "ready";
          startupMs = performance.now() - startedAtMs;
          input.onReady?.(UnievalScorerEvidenceSchema.parse({
            scorer: "unieval",
            listener,
            pid: observedPid,
            service_instance_id: observedInstanceId,
            health,
            outcome: ServerOutcomeSchema.parse({
              server_name: "fastapi-server",
              startup: "ready",
              startup_ms: startupMs,
              shutdown: "not_started",
              exit_code: null,
              log_filename: logFilename,
              log_available: logAvailable,
            }),
            errors: [],
          }));
          break;
        }
        if (healthReply.status !== 503 || !["loading", "failed", "stopping"].includes(health.status)) {
          throw new WorkflowError("HEALTH_FAILED", "health", "unieval", healthReply.status);
        }
        if (health.unieval.status !== "loading") {
          const failureSource = "failure_code" in health.unieval ? health.unieval.failure_code : null;
          throw new WorkflowError("HEALTH_FAILED", "health", "unieval", healthReply.status, failureSource);
        }
      } catch (error) {
        if (error instanceof WorkflowError && error.error.code !== "HTTP_FAILED") {
          throw error;
        }
      }
      const remaining = Math.max(0, deadline - performance.now());
      if (remaining > 0) {
        await sleep(Math.min(input.workflowSettings.poll_interval_ms, remaining));
      }
    }

    if (startupState !== "ready" || observedHealth === null || observedHealth.unieval.status !== "ready") {
      throw new WorkflowError("HEALTH_FAILED", "health", "unieval");
    }

    const readyUnievalHealth = observedHealth.unieval;
    await input.evaluate(async requestPayload => {
      if (exitObserved) {
        throw new WorkflowError("CHILD_EXITED", "evaluation", "unieval");
      }
      const encoded = Buffer.from(JSON.stringify(requestPayload), "utf8");
      if (encoded.byteLength > listener.max_body_bytes) {
        throw new WorkflowError("INPUT_TOO_LARGE", "evaluation", "unieval");
      }
      const callOperation = createChildContext(input.phaseOperation);
      const { status, data } = await callLocalJsonApi({
        method: "POST",
        url: `${origin}${UNIEVAL_EVALUATE_PATH}`,
        schema: UnievalResultSchema,
        timeoutMs:
          input.unievalSettings.queue.wait_timeout_ms
          + input.unievalSettings.evaluation.timeout_ms
          + input.unievalSettings.worker.shutdown_timeout_ms
          + input.workflowSettings.http_connect_timeout_ms,
        maxResponseBytes: input.workflowSettings.max_response_bytes,
        service: "unieval",
        phase: "evaluation",
        bodyBytes: encoded,
        operationMetadata: callOperation,
        responseTrace,
        signal: input.signal,
      });
      const nativeCode = data.errors[0]?.code;
      if (status !== (nativeCode === undefined ? 200 : UNIEVAL_ERROR_POLICIES[nativeCode].httpStatus ?? 500)) {
        throw new WorkflowError("RECEIPT_INVALID", "evaluation", "unieval", status);
      }
      if (data.request_id === null && data.correlation_id === null && data.status === "failed") {
        throw new WorkflowError("EVALUATION_FAILED", "evaluation", "unieval", status, nativeCode);
      }
      if (
        data.request_id !== requestPayload.request_id
        || data.correlation_id !== requestPayload.correlation_id
        || (data.model !== null && !isDeepStrictEqual(data.model, readyUnievalHealth.model))
        || (data.worker !== null && !isDeepStrictEqual(data.worker, readyUnievalHealth.worker))
        || (
          data.work.source_characters !== null
          && data.work.source_characters !== Array.from(requestPayload.source_text).length
        )
        || !isValidUnievalWork(data, requestPayload, input.unievalSettings.scoring)
      ) {
        throw new WorkflowError("RECEIPT_INVALID", "evaluation", "unieval", status);
      }
      return { status, result: data };
    });
  } catch (error) {
    startupMs ??= performance.now() - startedAtMs;
    if (startupState !== "ready" && (!(error instanceof WorkflowError) || error.error.phase !== "preparation")) {
      startupState = "failed";
    }
    const wrapped = error instanceof WorkflowError
      ? error
      : input.signal?.aborted
      ? new WorkflowError("TASK_CANCELLED", startupState === "ready" ? "evaluation" : "startup", "unieval")
      : new WorkflowError("STARTUP_FAILED", "startup", "api");
    outcomeErrorCode = wrapped.error.code;
    apiErrors.push(wrapped.error);
  } finally {
    if (child !== null && observedPid !== null) {
      const childRef = child;
      const pidRef = observedPid;
      const earlyExit = exitObserved || childRef.exitCode !== null || childRef.signalCode !== null;
      const sendSignal = (sig: NodeJS.Signals) => {
        if (process.platform !== "win32") {
          try { process.kill(-pidRef, sig); } catch { /* already gone */ }
        } else {
          try { childRef.kill(sig); } catch { /* already gone */ }
        }
      };
      if (!earlyExit) {
        sendSignal("SIGTERM");
      }
      const stopWaitMs = input.unievalSettings.api.shutdown_timeout_ms
        + input.unievalSettings.worker.shutdown_timeout_ms;
      const graceful = await waitExitWithin(stopWaitMs);
      if (!graceful) {
        shutdownState = "forced";
        sendSignal("SIGKILL");
        const forced = await waitExitWithin(input.unievalSettings.worker.forced_stop_ms);
        if (!forced) {
          shutdownState = "failed";
        }
        cleanupErrorCode = "SERVICE_STOP_FAILED";
        apiErrors.push(new WorkflowError("SERVICE_STOP_FAILED", "cleanup", "unieval").error);
      } else {
        await Promise.race([stderrDrainPromise, sleep(1_000)]);
        if (invalidStderrObserved) {
          cleanupErrorCode ??= "EVENT_STREAM_FAILED";
          apiErrors.push(new WorkflowError("EVENT_STREAM_FAILED", "cleanup", "unieval").error);
        }
        const cleanStop = !earlyExit && (exitCode === 0 || exitSignal === "SIGTERM" || exitCode === -15);
        if (cleanStop && cleanupErrorCode === null) {
          shutdownState = "stopped";
        } else {
          shutdownState = "failed";
          cleanupErrorCode ??= "SERVICE_STOP_FAILED";
          if (!cleanStop) {
            apiErrors.push(new WorkflowError("SERVICE_STOP_FAILED", "cleanup", "unieval").error);
          }
        }
      }
    }
  }

  return UnievalScorerEvidenceSchema.parse({
    scorer: "unieval",
    listener,
    pid: observedPid,
    service_instance_id: observedInstanceId,
    health: observedHealth,
    outcome: ServerOutcomeSchema.parse({
      server_name: "fastapi-server",
      startup: startupState,
      startup_ms: startupMs,
      shutdown: shutdownState,
      exit_code: exitCode ?? (exitSignal === "SIGTERM" ? -15 : exitSignal === "SIGKILL" ? -9 : null),
      log_filename: logFilename,
      log_available: logAvailable,
      error_code: outcomeErrorCode,
      cleanup_error_code: cleanupErrorCode,
    }),
    errors: apiErrors,
  });
}
