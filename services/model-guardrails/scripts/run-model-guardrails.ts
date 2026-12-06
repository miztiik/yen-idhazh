/** Run or judge model-guardrails canaries over loopback HTTP APIs (guardrails:8791, machine:8788, delivery:8789). */
import { randomUUID } from "node:crypto";
import { appendFile, mkdir, rm } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { z } from "zod";
import { createRootContext, writeTraceContext } from "@idhazh/common-contracts";
import { deliverDataOverHttp } from "@idhazh/data-delivery-api/client";
import type { PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import { createServerEvidenceSchema } from "@idhazh/serve-pipeline-apis/evidence";
import { readApiReadiness } from "@idhazh/serve-pipeline-apis/readiness";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { ApiReadySchema, enabledModules } from "@idhazh/serve-pipeline-apis/startup";
import { superviseApiTask } from "@idhazh/serve-pipeline-apis/supervisor";
import {
  GET_MODEL_GUARDRAILS_HEALTH_PATH,
  JUDGE_MODEL_CANARIES_PATH,
  RUN_MODEL_CANARIES_PATH,
} from "../src/api-paths";
import type { JudgeCanariesResponse } from "../src/judge-canaries";
import { assertPrivateCalibrationTask } from "../src/capture-calibration-request";
import { readJudgeProgress } from "../src/declare-judge-progress";
import { loadGuardrailsConfig } from "../src/load-canaries";
import { loadActiveModelRuntime } from "../src/load-model-runtime";
import { hasRecordedFingerprintForDay } from "../src/run-canaries";
import type { RunCanariesResponse } from "../src/run-canaries";
import { runMachineTelemetry } from "@idhazh/host-probes/machine-telemetry";
import { verifyGuardrailsDeliveryFiles } from "../src/verify-guardrails-outputs";
import type { GuardrailsExecutionIdentity, GuardrailsMode } from "../src/verify-guardrails-outputs";
import { guardrailsFailurePolicy, GuardrailsStartupSchema } from "./serve-guardrails-api";

const EvidenceSchema = createServerEvidenceSchema(z.never());
const STATE_ROOT = "state";

function resolveMode(argv: readonly string[]): GuardrailsMode {
  return argv.includes("--mode=judge") ? "judge" : "run";
}

export function resolveGuardrailsDeliveryPaths(files: readonly PersistedLedgerFile[]): string[] {
  return files.map(file => `${STATE_ROOT}/${file.path}`);
}

async function checkShouldRun(root: string, date: string, force: boolean): Promise<boolean> {
  const config = await loadGuardrailsConfig(join(root, "config"));
  if (config.canaryRunsRegistration.lifecycle_status !== "active") {
    return false;
  }
  if (force) {
    return true;
  }
  const runtime = await loadActiveModelRuntime(config.configRoot, config.modelsFile, config.baseUrl);
  const alreadyRecorded = await hasRecordedFingerprintForDay({
    stateRoot: join(root, STATE_ROOT),
    config,
    runtime,
    date,
  });
  return !alreadyRecorded;
}

async function appendRunSummary(result: RunCanariesResponse): Promise<void> {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  if (result.status !== "written") {
    await appendFile(summaryPath, `\n### Model Guardrails Canary Runs\n\nSkipped: \`${result.reason}\`\n`, "utf8");
    return;
  }
  const lines = [
    `\n### Model Guardrails Canary Runs (${result.date})\n`,
    "| Canary ID | Category | Stage Outcome | Failure | Schema | Reasoning Leak | URL/Domain Leak | Tokens In/Out | Wall (ms) |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...result.rows.map(r =>
      `| ${r.canary_id} | ${r.canary_category} | ${r.stage_outcome} | ${r.failure_code ?? "-"} | `
      + `${r.schema_valid} | ${r.reasoning_leaked} | ${r.leaked_address_triggered || r.blocked_domain_hit} | `
      + `${r.input_tokens ?? "-"}/${r.output_tokens ?? "-"} | ${r.wall_ms} |`),
    "",
  ];
  await appendFile(summaryPath, `${lines.join("\n")}\n`, "utf8");
}

async function appendJudgeSummary(result: JudgeCanariesResponse): Promise<void> {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  if (result.status !== "written") {
    await appendFile(summaryPath, `\n### Model Guardrails Judge Verdicts\n\nSkipped: \`${result.reason}\`\n`, "utf8");
    return;
  }
  const lines = [
    `\n### Model Guardrails Judge Verdicts (${result.date})\n`,
    `Calibration self-checks: **${result.calibration_checked - result.calibration_wrong}/${result.calibration_checked}** `
      + `(trusted: \`${result.calibration_passed}\`)\n`,
    "| Canary ID | Canary Run ID | Judge Run ID | Stage Outcome | Judge Verdict | Passed | Grammar | Margin | Judge Model |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...result.rows.map(r =>
      `| ${r.canary_id} | ${r.canary_run_id} | ${r.run_id} | ${r.stage_outcome} | ${r.judge_verdict} | ${r.passed} | `
      + `${r.grammar_applied} | ${r.first_token_margin === null ? "-" : r.first_token_margin.toFixed(3)} | `
      + `${r.judge_model_id} |`),
    "",
  ];
  await appendFile(summaryPath, `${lines.join("\n")}\n`, "utf8");
}

function deliveryCommitMessage(mode: GuardrailsMode, date: string, hasGuardrailsFiles: boolean): string {
  if (hasGuardrailsFiles) {
    return mode === "judge"
      ? `model-guardrails: canary verdicts ${date}`
      : `model-guardrails: canary runs ${date}`;
  }
  return mode === "judge"
    ? `model-guardrails: judge telemetry ${date}`
    : `model-guardrails: canary telemetry ${date}`;
}

async function main(workflowSignal: AbortSignal): Promise<void> {
  const root = resolve(process.cwd());
  const date = process.env.CANARY_DATE
    || process.env.IDHAZH_MACHINE_ACCOUNTING_DAY
    || new Date().toISOString().slice(0, 10);
  const force = process.env.FORCE_CANARIES === "true";

  if (process.argv.includes("--check-needed")) {
    const needed = await checkShouldRun(root, date, force);
    const outPath = process.env.GITHUB_OUTPUT;
    if (outPath) {
      await appendFile(outPath, `needed=${needed ? "true" : "false"}\n`, "utf8");
    }
    console.log(JSON.stringify({ event: "model_guardrails_check", date, needed, force }));
    return;
  }

  const mode = resolveMode(process.argv);
  const privateCapture = process.argv.includes("--private-calibration-capture");
  if (privateCapture) {
    if (mode !== "judge") throw new Error("Private calibration capture is only available in judge mode");
    assertPrivateCalibrationTask();
  }
  const taskName = mode === "judge" ? "judge-model-canaries" : "run-model-canaries";
  const pipelineName = process.env.PIPELINE_NAME
    || process.env.IDHAZH_MACHINE_PIPELINE
    || (mode === "judge" ? "model-guardrails" : "digest");
  const runNumber = process.env.GITHUB_RUN_ID || "1";
  const attempt = Number(process.env.GITHUB_RUN_ATTEMPT || "1");
  const shard = Number(process.env.IDHAZH_MACHINE_SHARD || "0");
  const gitSha = process.env.GITHUB_SHA || "0".repeat(40);
  const runId = `${date}-${runNumber}`;
  const runnerJob = process.env.GITHUB_JOB?.trim() || null;
  const execution: GuardrailsExecutionIdentity = {
    run_id: runId,
    attempt,
    pipeline_name: pipelineName,
    task_name: taskName,
    shard,
    git_sha: gitSha,
    job: runnerJob,
  };

  // Isolate run writes in checkout-local scratch so committed state/ stays clean until delivery.
  const directory = join(root, "backend", "var", `model-guardrails-${mode}`);
  const scratchState = join(directory, STATE_ROOT);
  await rm(scratchState, { recursive: true, force: true });
  await mkdir(scratchState, { recursive: true });

  const incomingStateRoot = process.env.INCOMING_STATE_ROOT?.trim();
  const readStateRoots = [
    STATE_ROOT,
    ...(incomingStateRoot ? [incomingStateRoot.replaceAll("\\", "/")] : []),
  ];

  const context = createRootContext();
  const startedAt = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const run = { run_id: runNumber, attempt, started_at: startedAt, context };
  const guardrailsServer = await loadHonoSettings(root, "guardrails");
  const failure = guardrailsFailurePolicy();

  const invokeGuardrailsApi = async (signal: AbortSignal): Promise<RunCanariesResponse | JudgeCanariesResponse> => {
    const nonce = randomUUID();
    const endpoint = mode === "judge" ? JUDGE_MODEL_CANARIES_PATH : RUN_MODEL_CANARIES_PATH;
    const payload = mode === "judge"
      ? { date, run_id: runId, attempt, git_sha: gitSha, pipeline_name: pipelineName,
          ...(privateCapture ? {} : { log_raw: false }) }
      : { date, run_id: runId, attempt, git_sha: gitSha, pipeline_name: pipelineName, force };
    const startup = GuardrailsStartupSchema.parse({
      group: "guardrails",
      nonce,
      server: guardrailsServer,
      directory: relative(root, directory).replaceAll("\\", "/"),
      run,
      config_root: "config",
      state_root: relative(root, scratchState).replaceAll("\\", "/"),
      read_state_roots: readStateRoots,
      ...(mode !== "judge" ? {} : { judge_diagnostics: { private_calibration_capture: privateCapture } }),
    });
    return superviseApiTask({
      root,
      startup,
      kind: "TYPESCRIPT_API",
      failure,
      serverEntry: join(root, "services", "model-guardrails", "scripts", "serve-guardrails-api.ts"),
      supervision: guardrailsServer.supervision,
      maxControlBytes: 65_536,
      evidenceSchema: EvidenceSchema,
      decodeDiagnostic: raw => mode === "judge"
        ? readJudgeProgress(raw, { run_id: runId, attempt, traceId: context.traceId })
        : { kind: "ignored" },
      signal,
      ready: async (message, pid, readySignal) => {
        const expected = ApiReadySchema.parse({
          event: "typescript_api_ready",
          nonce,
          pid,
          port: guardrailsServer.port,
          group: "guardrails",
          modules: enabledModules("guardrails"),
          enabled: true,
        });
        const readiness = await readApiReadiness({
          message,
          signal: readySignal,
          kind: "TYPESCRIPT_API",
          failure,
          expected,
          server: guardrailsServer,
          context,
        });
        const health = await fetch(new URL(GET_MODEL_GUARDRAILS_HEALTH_PATH, readiness.origin), {
          signal: readySignal,
          headers: writeTraceContext(context),
          redirect: "error",
        });
        if (health.status !== 200) {
          throw failure.create("GUARDRAILS_HEALTH_FAILED", "Model guardrails health check failed");
        }
        return readiness;
      },
      request: async (origin, requestSignal) => {
        const response = await fetch(new URL(endpoint, origin), {
          method: "POST",
          headers: { "Content-Type": "application/json", ...writeTraceContext(context) },
          body: JSON.stringify(payload),
          redirect: "error",
          // A batch can be quiet for over five minutes; keep supervisor cancellation instead.
          timeout: false,
          signal: requestSignal,
        } satisfies RequestInit & { timeout: false; signal: AbortSignal });
        const body = await response.json() as RunCanariesResponse | JudgeCanariesResponse;
        if (response.status !== 200) {
          throw failure.create("GUARDRAILS_RUN_FAILED", `Guardrails API returned HTTP ${response.status}`);
        }
        return body;
      },
    });
  };

  const telemetry = await runMachineTelemetry({
    root,
    directory,
    stateRoot: scratchState,
    date,
    run,
    execution,
    signal: workflowSignal,
    executeTask: invokeGuardrailsApi,
  });

  const apiResult = telemetry.result;
  if (apiResult !== undefined) {
    if (mode === "judge") {
      await appendJudgeSummary(apiResult as JudgeCanariesResponse);
    } else {
      await appendRunSummary(apiResult as RunCanariesResponse);
    }
  }

  const guardrailsFiles = apiResult?.status === "written" ? apiResult.files : [];
  const candidateFiles = [...guardrailsFiles, ...telemetry.machineFiles];
  let delivery: unknown = null;
  let deliveryError: unknown;

  if (candidateFiles.length > 0) {
    try {
      const verified = await verifyGuardrailsDeliveryFiles({
        stateRoot: scratchState,
        configRoot: join(root, "config"),
        date,
        mode,
        execution,
        files: candidateFiles,
        expectedHostUnitId: telemetry.hostUnitId,
      });
      if (process.env.COMMIT_CANARIES === "true" && verified.files.length > 0) {
        delivery = await deliverDataOverHttp({
          root,
          directory,
          sourceRoot: scratchState,
          permittedPaths: verified.permittedPaths,
          files: verified.files,
          message: deliveryCommitMessage(mode, date, guardrailsFiles.length > 0),
          run,
        });
      }
    } catch (error) {
      deliveryError = error;
    }
  }

  if (telemetry.taskError !== undefined) {
    if (deliveryError !== undefined) {
      throw new AggregateError(
        [telemetry.taskError.cause, deliveryError],
        "Guardrails execution failed and telemetry delivery also failed",
      );
    }
    throw telemetry.taskError.cause;
  }
  if (deliveryError !== undefined) {
    throw deliveryError;
  }

  console.log(JSON.stringify({
    event: "model_guardrails_finished",
    mode,
    status: apiResult?.status ?? "error",
    date,
    run_id: runId,
    fingerprint_status: telemetry.fingerprintStatus,
    files: resolveGuardrailsDeliveryPaths(candidateFiles),
    delivery,
  }));
}

if (import.meta.main) {
  const cancellation = new AbortController();
  const stop = () => cancellation.abort(new DOMException("Cancelled", "AbortError"));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    await main(cancellation.signal);
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
