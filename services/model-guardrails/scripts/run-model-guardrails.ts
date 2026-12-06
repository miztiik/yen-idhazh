/** Run or judge model-guardrails canaries over loopback HTTP APIs (guardrails:8791, machine:8788, delivery:8789). */
import { randomUUID } from "node:crypto";
import { appendFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { z } from "zod";
import { createRootContext, HOST_FINGERPRINT_PRODUCER, writeTraceContext } from "@idhazh/common-contracts";
import { requestFingerprint } from "@idhazh/host-fingerprints/client";
import { loadConfig as loadFingerprintConfig, loadSettings as loadFingerprintSettings } from "@idhazh/host-fingerprints/config";
import type { FingerprintResponse } from "@idhazh/host-fingerprints/response";
import { superviseMachineApiTask } from "@idhazh/host-probes/machine-supervisor";
import type { PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import { createServerEvidenceSchema } from "@idhazh/serve-pipeline-apis/evidence";
import { readApiReadiness } from "@idhazh/serve-pipeline-apis/readiness";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { ApiReadySchema, enabledModules } from "@idhazh/serve-pipeline-apis/startup";
import { superviseApiTask } from "@idhazh/serve-pipeline-apis/supervisor";
import { RECORD_TASK_PERFORMANCE_PATH, RecordTaskPerformanceResponseSchema } from "@idhazh/task-performance/api";
import { loadTaskPerformanceSettings, resolveTaskMemory } from "@idhazh/task-performance/config";
import { startTaskTimer } from "@idhazh/task-performance/timer";
import {
  GET_GUARDRAILS_DELIVERY_HEALTH_PATH,
  GET_MODEL_GUARDRAILS_HEALTH_PATH,
  JUDGE_MODEL_CANARIES_PATH,
  PERSIST_GUARDRAILS_DATA_PATH,
  RUN_MODEL_CANARIES_PATH,
} from "../src/api-paths";
import type { JudgeCanariesResponse } from "../src/judge-canaries";
import { loadGuardrailsConfig } from "../src/load-canaries";
import { loadActiveModelRuntime } from "../src/load-model-runtime";
import { hasRecordedFingerprintForDay } from "../src/run-canaries";
import type { RunCanariesResponse } from "../src/run-canaries";
import { guardrailsFailurePolicy } from "./serve-guardrails-api";

const EvidenceSchema = createServerEvidenceSchema(z.never());
const STATE_ROOT = "state";
const PERMITTED_PATHS = [
  `${STATE_ROOT}/raw/model-guardrails/canary-runs`,
  `${STATE_ROOT}/raw/model-guardrails/canary-verdicts`,
  `${STATE_ROOT}/raw/host-fingerprint`,
  `${STATE_ROOT}/raw/task-performance`,
] as const;

type RunnerMode = "run" | "judge";

function resolveMode(argv: readonly string[]): RunnerMode {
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

async function deliverOverHttp(input: {
  root: string;
  directory: string;
  run: { run_id: string; attempt: number; started_at: string; context: ReturnType<typeof createRootContext> };
  paths: readonly string[];
  message: string;
}): Promise<unknown> {
  const deliveryServer = await loadHonoSettings(input.root, "delivery");
  const failure = guardrailsFailurePolicy();
  const nonce = randomUUID();
  return superviseApiTask({
    root: input.root,
    startup: {
      group: "delivery",
      nonce,
      server: deliveryServer,
      directory: relative(input.root, input.directory).replaceAll("\\", "/"),
      run: input.run,
      permitted_paths: [...PERMITTED_PATHS],
    } as Parameters<typeof superviseApiTask>[0]["startup"],
    kind: "TYPESCRIPT_API",
    failure,
    serverEntry: join(input.root, "services", "model-guardrails", "scripts", "serve-delivery-api.ts"),
    supervision: deliveryServer.supervision,
    maxControlBytes: 65_536,
    evidenceSchema: EvidenceSchema,
    decodeDiagnostic: () => ({ kind: "ignored" as const }),
    ready: async (message, pid, signal) => {
      const expected = ApiReadySchema.parse({
        event: "typescript_api_ready",
        nonce,
        pid,
        port: deliveryServer.port,
        group: "delivery",
        modules: enabledModules("delivery"),
        enabled: true,
      });
      const readiness = await readApiReadiness({
        message,
        signal,
        kind: "TYPESCRIPT_API",
        failure,
        expected,
        server: deliveryServer,
        context: input.run.context,
      });
      const health = await fetch(new URL(GET_GUARDRAILS_DELIVERY_HEALTH_PATH, readiness.origin), {
        signal,
        headers: writeTraceContext(input.run.context),
        redirect: "error",
      });
      if (health.status !== 200) {
        throw failure.create("DELIVERY_HEALTH_FAILED", "Data delivery health check failed");
      }
      return readiness;
    },
    request: async (origin, signal) => {
      const response = await fetch(new URL(PERSIST_GUARDRAILS_DATA_PATH, origin), {
        method: "POST",
        headers: { "Content-Type": "application/json", ...writeTraceContext(input.run.context) },
        body: JSON.stringify({ paths: input.paths, message: input.message }),
        redirect: "error",
        signal,
      });
      const body = await response.json();
      if (response.status !== 200) {
        throw failure.create("DELIVERY_HTTP_FAILED", `Delivery API returned HTTP ${response.status}`);
      }
      return body;
    },
  });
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
    "| Canary ID | Stage Outcome | Judge Verdict | Passed | Grammar | Margin | Judge Model |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...result.rows.map(r =>
      `| ${r.canary_id} | ${r.stage_outcome} | ${r.judge_verdict} | ${r.passed} | `
      + `${r.grammar_applied} | ${r.first_token_margin === null ? "-" : r.first_token_margin.toFixed(3)} | `
      + `${r.judge_model_id} |`),
    "",
  ];
  await appendFile(summaryPath, `${lines.join("\n")}\n`, "utf8");
}

async function main(): Promise<void> {
  const root = resolve(process.cwd());
  const date = process.env.CANARY_DATE || new Date().toISOString().slice(0, 10);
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
  const taskName = mode === "judge" ? "judge-model-canaries" : "run-model-canaries";
  const pipelineName = process.env.PIPELINE_NAME || (mode === "judge" ? "model-guardrails" : "digest");
  const runNumber = process.env.GITHUB_RUN_ID || "1";
  const attempt = Number(process.env.GITHUB_RUN_ATTEMPT || "1");
  const gitSha = process.env.GITHUB_SHA || "0".repeat(40);
  const runId = `${date}-${runNumber}`;
  const runnerJob = process.env.GITHUB_JOB;
  const execution = { run_id: runId, attempt, pipeline_name: pipelineName, shard: 0, git_sha: gitSha };
  const writer = { ...execution, task_name: taskName };
  const directory = resolve(process.env.RUNNER_TEMP || join(root, "backend", "var"), `model-guardrails-${mode}`);
  const context = createRootContext();
  const startedAt = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const run = { run_id: runNumber, attempt, started_at: startedAt, context };

  const settingsPath = join(root, "config", "idhazh.json");
  const [guardrailsServer, machineServer, taskSettings, fingerprintConfig, fingerprintSettings] = await Promise.all([
    loadHonoSettings(root, "guardrails"),
    loadHonoSettings(root, "machine"),
    loadTaskPerformanceSettings(settingsPath),
    loadFingerprintConfig(join(root, "config", "host-fingerprints.json")),
    loadFingerprintSettings(settingsPath),
  ]);

  const failure = guardrailsFailurePolicy();
  const stopTimer = startTaskTimer();
  let apiResult: RunCanariesResponse | JudgeCanariesResponse | undefined;
  let machineFiles: PersistedLedgerFile[] = [];

  const invokeGuardrailsApi = async (): Promise<RunCanariesResponse | JudgeCanariesResponse> => {
    const nonce = randomUUID();
    const endpoint = mode === "judge" ? JUDGE_MODEL_CANARIES_PATH : RUN_MODEL_CANARIES_PATH;
    const payload = mode === "judge"
      ? { date, run_id: runId, attempt, git_sha: gitSha }
      : { date, run_id: runId, attempt, git_sha: gitSha, force };
    return superviseApiTask({
      root,
      startup: {
        group: "guardrails",
        nonce,
        server: guardrailsServer,
        directory: relative(root, directory).replaceAll("\\", "/"),
        run,
        config_root: "config",
        state_root: STATE_ROOT,
      } as Parameters<typeof superviseApiTask>[0]["startup"],
      kind: "TYPESCRIPT_API",
      failure,
      serverEntry: join(root, "services", "model-guardrails", "scripts", "serve-guardrails-api.ts"),
      supervision: guardrailsServer.supervision,
      maxControlBytes: 65_536,
      evidenceSchema: EvidenceSchema,
      decodeDiagnostic: () => ({ kind: "ignored" as const }),
      ready: async (message, pid, signal) => {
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
          signal,
          kind: "TYPESCRIPT_API",
          failure,
          expected,
          server: guardrailsServer,
          context,
        });
        const health = await fetch(new URL(GET_MODEL_GUARDRAILS_HEALTH_PATH, readiness.origin), {
          signal,
          headers: writeTraceContext(context),
          redirect: "error",
        });
        if (health.status !== 200) {
          throw failure.create("GUARDRAILS_HEALTH_FAILED", "Model guardrails health check failed");
        }
        return readiness;
      },
      request: async (origin, signal) => {
        const response = await fetch(new URL(endpoint, origin), {
          method: "POST",
          headers: { "Content-Type": "application/json", ...writeTraceContext(context) },
          body: JSON.stringify(payload),
          redirect: "error",
          // A batch can be quiet for over five minutes; keep supervisor cancellation instead.
          timeout: false,
          signal,
        } satisfies RequestInit & { timeout: false; signal: AbortSignal });
        const body = await response.json() as RunCanariesResponse | JudgeCanariesResponse;
        if (response.status !== 200) {
          throw failure.create("GUARDRAILS_RUN_FAILED", `Guardrails API returned HTTP ${response.status}`);
        }
        return body;
      },
    });
  };

  await superviseMachineApiTask({
    root,
    startup: {
      group: "machine",
      nonce: randomUUID(),
      server: machineServer,
      directory: relative(root, directory).replaceAll("\\", "/"),
      state_root: STATE_ROOT,
      registry_path: "config/ledgers.json",
      run,
      task_performance: {
        ...execution,
        ...(runnerJob === undefined ? {} : { runner_job: runnerJob }),
        accounting_days: [date],
      },
      task_profile_memory_enabled: resolveTaskMemory(process.env.MEMORY_PROFILING, taskSettings),
    },
    request: async (machineOrigin, signal) => {
      let fingerprint: FingerprintResponse | undefined;
      let taskFailure: { cause: unknown } | undefined;
      try {
        fingerprint = await requestFingerprint(machineOrigin, {
          date,
          writer: { ...writer, job: runnerJob ?? null, producer: HOST_FINGERPRINT_PRODUCER },
        }, fingerprintConfig, fingerprintSettings, signal);
        apiResult = await invokeGuardrailsApi();
      } catch (cause) {
        taskFailure = { cause };
        throw cause;
      } finally {
        const elapsed = stopTimer();
        try {
          const response = await fetch(new URL(RECORD_TASK_PERFORMANCE_PATH, machineOrigin), {
            method: "POST",
            headers: { "Content-Type": "application/json", ...writeTraceContext(context) },
            body: JSON.stringify({
              date,
              writer,
              measurement: {
                task_kind: "workflow-task",
                outcome: taskFailure === undefined ? "success" : "error",
                ...elapsed,
                host_unit_id: fingerprint?.files[0]?.unit_id ?? null,
              },
            }),
            redirect: "error",
            signal,
          });
          if (!response.ok) {
            await response.body?.cancel();
            throw new Error(`Task Performance API returned HTTP ${response.status}`);
          }
          const performance = RecordTaskPerformanceResponseSchema.parse(await response.json());
          machineFiles = [...(fingerprint?.files ?? []), ...performance.files];
        } catch (error) {
          if (taskFailure !== undefined) {
            throw new AggregateError([taskFailure.cause, error], "Guardrails task and performance recording failed");
          }
          throw error;
        }
      }
    },
  });

  if (apiResult === undefined) return;
  if (mode === "judge") {
    await appendJudgeSummary(apiResult as JudgeCanariesResponse);
  } else {
    await appendRunSummary(apiResult as RunCanariesResponse);
  }

  if (apiResult.status !== "written") {
    console.log(JSON.stringify({ event: "model_guardrails_finished", mode, result: apiResult }));
    return;
  }

  const pathsToCommit = resolveGuardrailsDeliveryPaths([...apiResult.files, ...machineFiles]);
  let delivery: unknown = null;
  if (process.env.COMMIT_CANARIES === "true" && pathsToCommit.length > 0) {
    delivery = await deliverOverHttp({
      root,
      directory,
      run,
      paths: pathsToCommit,
      message: mode === "judge"
        ? `model-guardrails: canary verdicts ${date}`
        : `model-guardrails: canary runs ${date}`,
    });
  }
  console.log(JSON.stringify({
    event: "model_guardrails_finished",
    mode,
    status: apiResult.status,
    date,
    run_id: runId,
    files: pathsToCommit,
    delivery,
  }));
}

if (import.meta.main) {
  await main();
}
