/** Run or judge model-guardrails canaries over loopback HTTP APIs (guardrails:8791, machine:8788, delivery:8789). */
import { appendFile, mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { createChildContext, createCloudEvent, writeTraceContext } from "@idhazh/common-contracts";
import { readServingBinding } from "@idhazh/llama-serving/binding";
import { serverLogFilename } from "@idhazh/serve-pipeline-apis/evidence";
import { recordEventLine } from "@idhazh/common-contracts/write-event-line";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { PrivatePathSchema } from "@idhazh/serve-pipeline-apis/startup";
import { JUDGE_MODEL_CANARIES_PATH, RUN_MODEL_CANARIES_PATH } from "../src/api-paths";
import { CanaryExchangeEventDataSchema, CanarySummaryExchangeSchema, STANDALONE_CANARY_PIPELINE } from "../src/declare-canary-exchange";
import type { CanaryExchange, CanarySummaryExchange } from "../src/declare-canary-exchange";
import { JudgeCanariesResponseSchema } from "../src/declare-judge-api";
import type { JudgeCanariesResponse } from "../src/declare-judge-api";
import { readJudgeProgress } from "../src/declare-judge-progress";
import { loadGuardrailsConfig } from "../src/load-canaries";
import { CanarySuiteSchema, readPendingCanaries } from "../src/run-canaries";
import type { CanarySuite, RunCanariesResponse } from "../src/run-canaries";
import { runMachineTelemetry } from "@idhazh/host-probes/machine-telemetry";
import type { GuardrailsMode } from "../src/verify-guardrails-outputs";
import { callGuardrailsListener } from "./call-guardrails-listener";
import { deliverGuardrailsFiles } from "./deliver-guardrails-files";
import { readGuardrailsDate, readGuardrailsExecution, readGuardrailsRun } from "./read-guardrails-run";
import { renderJudgeSummary, renderRunSummary } from "./render-canary-summary";

const SummaryResponseSchema = z.looseObject({ exchanges: z.array(CanarySummaryExchangeSchema).optional() });
const STATE_ROOT = "state";
type GuardrailsResponse = (
  { mode: "judge"; result: JudgeCanariesResponse } | { mode: "run"; result: RunCanariesResponse }
) & { exchanges: CanarySummaryExchange[] | undefined };

async function checkShouldRun(root: string, date: string, force: boolean, suite: CanarySuite): Promise<boolean> {
  const config = await loadGuardrailsConfig(join(root, "config"));
  if (config.canaryRunsRegistration.lifecycle_status !== "active") {
    return false;
  }
  if (force || suite === "model_selection") {
    return true;
  }
  const pending = await readPendingCanaries({
    stateRoot: join(root, STATE_ROOT),
    config,
    date,
  });
  return pending.length > 0;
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
  const force = process.env.FORCE_CANARIES === "true";
  const suite = CanarySuiteSchema.parse(process.env.CANARY_SUITE || "alarm");
  const { values } = parseArgs({
    options: {
      "check-needed": { type: "boolean" }, mode: { type: "string", default: "run" },
      "serving-config-root": { type: "string", default: "config" },
    },
  });

  if (values["check-needed"]) {
    const date = readGuardrailsDate(process.env);
    const needed = await checkShouldRun(root, date, force, suite);
    const outPath = process.env.GITHUB_OUTPUT;
    if (outPath) {
      await appendFile(outPath, `needed=${needed ? "true" : "false"}\n`, "utf8");
    }
    process.stdout.write(`${recordEventLine({ event: "model_guardrails_check", date, needed, force, suite })}\n`);
    return;
  }

  const mode = z.enum(["run", "judge"]).parse(values.mode);
  const servingConfigRoot = PrivatePathSchema.parse(values["serving-config-root"]);
  const identity = readGuardrailsRun(process.env);
  const { date, runId, attempt } = identity;
  const context = createChildContext(readServingBinding().context);
  const run = { ...identity.run, context };
  const execution = readGuardrailsExecution(process.env, identity, {
    taskName: mode === "judge" ? "judge-model-canaries" : "run-model-canaries",
    defaultPipeline: mode === "judge" ? "model-guardrails" : "digest",
  });
  const { pipeline_name: pipelineName, git_sha: gitSha, job: runnerJob } = execution;

  // Isolate run writes in checkout-local scratch so committed state/ stays clean until delivery.
  const directory = join(root, "backend", "var", `model-guardrails-${mode}`);
  const scratchState = join(directory, STATE_ROOT);
  await rm(scratchState, { recursive: true, force: true });
  await mkdir(scratchState, { recursive: true });

  const incomingStateRoot = process.env.INCOMING_STATE_ROOT?.trim().replaceAll("\\", "/");
  const readStateRoots = [STATE_ROOT, ...(incomingStateRoot ? [incomingStateRoot] : [])];
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  const reportExchanges = Boolean(summaryPath) && pipelineName === STANDALONE_CANARY_PIPELINE &&
    runnerJob === (mode === "judge" ? "judge-canaries" : "run-canaries");

  const invokeGuardrailsApi = (signal: AbortSignal): Promise<GuardrailsResponse> => {
    const endpoint = mode === "judge" ? JUDGE_MODEL_CANARIES_PATH : RUN_MODEL_CANARIES_PATH;
    const payload = mode === "judge"
      ? { date, run_id: runId, attempt, git_sha: gitSha, pipeline_name: pipelineName }
      : { date, run_id: runId, attempt, git_sha: gitSha, pipeline_name: pipelineName, force, suite };
    return callGuardrailsListener({
      root,
      directory,
      stateRoot: scratchState,
      run,
      signal,
      readStateRoots,
      live: { mode, config_root: servingConfigRoot },
      ...(reportExchanges ? { summaryScope: {
        run_id: runId, attempt, git_sha: gitSha,
        ...(mode === "judge" && incomingStateRoot ? { handoff_root: incomingStateRoot } : {}),
      } } : {}),
      decodeDiagnostic: raw => mode === "judge"
        ? readJudgeProgress(raw, { run_id: runId, attempt, traceId: context.traceId })
        : { kind: "ignored" },
      request: async (origin, requestSignal, failure) => {
        const response = await fetch(new URL(endpoint, origin), {
          method: "POST",
          headers: { "Content-Type": "application/json", ...writeTraceContext(context) },
          body: JSON.stringify(payload),
          redirect: "error",
          // A batch can be quiet for over five minutes; keep supervisor cancellation instead.
          timeout: false,
          signal: requestSignal,
        } satisfies RequestInit & { timeout: false; signal: AbortSignal });
        if (response.status !== 200) {
          throw failure.create("GUARDRAILS_RUN_FAILED", `Guardrails API returned HTTP ${response.status}`);
        }
        const { exchanges, ...body } = SummaryResponseSchema.parse(await response.json());
        if ((exchanges !== undefined) !== reportExchanges) {
          throw failure.create("GUARDRAILS_SUMMARY_SCOPE_MISMATCH", "Guardrails response did not match the summary scope");
        }
        return mode === "judge"
          ? { mode, result: JudgeCanariesResponseSchema.parse(body), exchanges }
          : { mode, result: body as RunCanariesResponse, exchanges };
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

  const response = telemetry.result;
  const apiResult = response?.result;
  if (response !== undefined && summaryPath) {
    const { exchanges } = response;
    const summary = response.mode === "judge"
      ? renderJudgeSummary(response.result, exchanges)
      : renderRunSummary(response.result, exchanges);
    await appendFile(summaryPath, summary, "utf8");
    for (const exchange of exchanges ?? []) {
      const loggedExchange: CanaryExchange = exchange.case.kind === "calibration"
        ? { ...exchange, case: { kind: "calibration", id: exchange.case.id, expected: exchange.case.expected } }
        : exchange;
      const event = createCloudEvent({
        source: "/services/model-guardrails",
        type: "model_guardrails.canary_exchange",
        context,
        data: { run_id: runId, attempt, mode, exchange: loggedExchange },
        parseData: value => CanaryExchangeEventDataSchema.parse(value),
      });
      // Keep legacy Actions workflow commands inert inside the JSON line.
      const line = JSON.stringify(event).replaceAll("#", "\\u0023");
      writeLogLine(recordEventLine(event, line).replaceAll("#", "\\u0023"));
      await appendFile(join(directory, serverLogFilename("guardrails", run)), `${line}\n`, "utf8");
    }
  }

  const guardrailsFiles = apiResult?.status === "written" ? apiResult.files : [];
  const { delivery, targets } = await deliverGuardrailsFiles({
    root,
    directory,
    stateRoot: scratchState,
    date,
    mode,
    execution,
    run,
    files: [...guardrailsFiles, ...telemetry.machineFiles],
    hostUnitId: telemetry.hostUnitId,
    taskError: telemetry.taskError,
    commit: process.env.COMMIT_CANARIES === "true",
    message: deliveryCommitMessage(mode, date, guardrailsFiles.length > 0),
  });

  process.stdout.write(`${recordEventLine({
    event: "model_guardrails_finished",
    mode,
    status: apiResult?.status ?? "error",
    date,
    run_id: runId,
    fingerprint_status: telemetry.fingerprintStatus,
    files: targets,
    delivery,
  })}\n`);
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
