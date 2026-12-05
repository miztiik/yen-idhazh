/** Check daily fingerprint skip or supervise the guardrails API, time it via machine:8788, and commit Parquet receipts. */
import { randomUUID } from "node:crypto";
import { appendFile, readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { z } from "zod";
import { createRootContext, writeTraceContext } from "@idhazh/common-contracts";
import { safe_persist_data, SafePersistDataCommitterSchema } from "@idhazh/data-delivery";
import { superviseMachineApiTask } from "@idhazh/host-probes/machine-supervisor";
import { createServerEvidenceSchema } from "@idhazh/serve-pipeline-apis/evidence";
import { readApiReadiness } from "@idhazh/serve-pipeline-apis/readiness";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { ApiReadySchema, enabledModules } from "@idhazh/serve-pipeline-apis/startup";
import { superviseApiTask } from "@idhazh/serve-pipeline-apis/supervisor";
import { RECORD_TASK_PERFORMANCE_PATH } from "@idhazh/task-performance/api";
import { loadTaskPerformanceSettings, resolveTaskMemory } from "@idhazh/task-performance/config";
import { startTaskTimer } from "@idhazh/task-performance/timer";
import { GET_MODEL_GUARDRAILS_HEALTH_PATH, RUN_MODEL_CANARIES_PATH } from "../src/api-paths";
import { loadGuardrailsConfig } from "../src/load-canaries";
import { loadActiveModelRuntime } from "../src/load-model-runtime";
import { hasRecordedFingerprintForDay } from "../src/run-canaries";
import type { RunCanariesResponse } from "../src/run-canaries";
import { guardrailsFailurePolicy } from "./serve-guardrails-api";

const EvidenceSchema = createServerEvidenceSchema(z.never());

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
    stateRoot: join(root, "state"),
    config,
    runtime,
    date,
  });
  return !alreadyRecorded;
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

  const runNumber = process.env.GITHUB_RUN_ID || "1";
  const attempt = Number(process.env.GITHUB_RUN_ATTEMPT || "1");
  const gitSha = process.env.GITHUB_SHA || "0".repeat(40);
  const runId = `${date}-${runNumber}`;
  const directory = resolve(process.env.RUNNER_TEMP || join(root, "backend", "var"), "model-guardrails");
  const context = createRootContext();
  const startedAt = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const run = { run_id: runNumber, attempt, started_at: startedAt, context };

  const [guardrailsServer, machineServer, taskSettings] = await Promise.all([
    loadHonoSettings(root, "guardrails"),
    loadHonoSettings(root, "machine"),
    loadTaskPerformanceSettings(join(root, "config", "idhazh.json")),
  ]);

  const failure = guardrailsFailurePolicy();
  const stopTimer = startTaskTimer();
  let canaryResult: RunCanariesResponse | undefined;
  let taskFiles: string[] = [];

  const runTask = async (): Promise<RunCanariesResponse> => {
    const nonce = randomUUID();
    return superviseApiTask({
      root,
      startup: {
        group: "guardrails",
        nonce,
        server: guardrailsServer,
        directory: relative(root, directory).replaceAll("\\", "/"),
        run,
        config_root: "config",
        state_root: "state",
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
        const response = await fetch(new URL(RUN_MODEL_CANARIES_PATH, origin), {
          method: "POST",
          headers: { "Content-Type": "application/json", ...writeTraceContext(context) },
          body: JSON.stringify({
            date,
            run_id: runId,
            attempt,
            git_sha: gitSha,
            force,
          }),
          redirect: "error",
          signal,
        });
        const body = await response.json() as RunCanariesResponse;
        if (response.status !== 200) {
          throw failure.create("GUARDRAILS_RUN_FAILED", `Guardrails API returned HTTP ${response.status}`);
        }
        return body;
      },
    });
  };

  let outcome: "success" | "error" = "success";
  await superviseMachineApiTask({
    root,
    startup: {
      group: "machine",
      nonce: randomUUID(),
      server: machineServer,
      directory: relative(root, directory).replaceAll("\\", "/"),
      state_root: "state",
      registry_path: "config/ledgers.json",
      run,
      task_performance: {
        run_id: runId,
        attempt,
        pipeline_name: "digest",
        shard: 0,
        git_sha: gitSha,
        accounting_days: [date],
      },
      task_profile_memory_enabled: resolveTaskMemory(process.env.MEMORY_PROFILING, taskSettings),
    },
    request: async (machineOrigin, signal) => {
      try {
        canaryResult = await runTask();
      } catch (error) {
        outcome = "error";
        throw error;
      } finally {
        const elapsed = stopTimer();
        const perfResponse = await fetch(new URL(RECORD_TASK_PERFORMANCE_PATH, machineOrigin), {
          method: "POST",
          headers: { "Content-Type": "application/json", ...writeTraceContext(context) },
          body: JSON.stringify({
            date,
            writer: {
              run_id: runId,
              attempt,
              pipeline_name: "digest",
              task_name: "run-model-canaries",
              shard: 0,
              git_sha: gitSha,
            },
            measurement: {
              task_kind: "workflow-task",
              outcome,
              started_at: elapsed.started_at,
              finished_at: elapsed.finished_at,
              elapsed_ms: elapsed.elapsed_ms,
            },
          }),
          redirect: "error",
          signal,
        });
        if (perfResponse.ok) {
          const perfJson = await perfResponse.json() as { status: string; files?: { path: string }[] };
          if (perfJson.status === "written" && Array.isArray(perfJson.files)) {
            taskFiles = perfJson.files.map(file => file.path);
          }
        }
      }
    },
  });

  if (canaryResult === undefined || canaryResult.status !== "written") {
    console.log(JSON.stringify({ event: "model_guardrails_finished", result: canaryResult ?? null }));
    return;
  }

  const pathsToCommit = [
    ...canaryResult.files.map(file => file.path),
    ...taskFiles,
  ];
  if (process.env.COMMIT_CANARIES === "true" && pathsToCommit.length > 0) {
    const [committerRaw, retryRaw] = await Promise.all([
      readFile(join(root, "config", "data-delivery.json"), "utf8"),
      readFile(join(root, "config", "push-retry.json"), "utf8"),
    ]);
    const committer = SafePersistDataCommitterSchema.parse(JSON.parse(committerRaw));
    const retry = JSON.parse(retryRaw);
    await safe_persist_data({
      sourceRoot: root,
      files: pathsToCommit.map(rel => ({ sourcePath: rel, targetPath: rel })),
      permittedPaths: [
        "state/raw/model-guardrails/canary-runs",
        "state/raw/task-performance",
      ],
      destination: { kind: "git", repository: root },
      committer,
      message: `model-guardrails: canary runs ${date}`,
      retry,
    });
  }
  console.log(JSON.stringify({
    event: "model_guardrails_finished",
    status: canaryResult.status,
    date,
    run_id: runId,
    canary_count: canaryResult.canary_count,
    summarized_count: canaryResult.summarized_count,
    blocked_count: canaryResult.blocked_count,
    failed_count: canaryResult.failed_count,
    files: pathsToCommit,
  }));
}

if (import.meta.main) {
  await main();
}
