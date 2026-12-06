/** Do the model-guardrails API, machine telemetry, pre-commit verifier, and standardized delivery work end to end? */
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRootContext, CurrentTaskPerformanceRowSchema, TASK_PERFORMANCE_VERSION } from "@idhazh/common-contracts";
import { deliverDataOverHttp } from "@idhazh/data-delivery-api/client";
import { PersistedLedgerFileSchema, readPrivateRawDay } from "@idhazh/ledger-file-writer";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { ApiReadySchema, enabledModules } from "@idhazh/serve-pipeline-apis/startup";
import { resolveGuardrailsDeliveryPaths } from "../scripts/run-model-guardrails";
import {
  GET_MODEL_GUARDRAILS_HEALTH_PATH,
  JUDGE_MODEL_CANARIES_PATH,
  RUN_MODEL_CANARIES_PATH,
} from "../src/api-paths";
import { createGuardrailsApp } from "../src/create-guardrails-app";
import { loadGuardrailsConfig } from "../src/load-canaries";
import { assertNoAmbientProxy } from "../src/load-model-runtime";
import type { ActiveModelRuntime, ModelTransport } from "../src/load-model-runtime";
import { executeModelCanaries } from "../src/run-canaries";
import { runMachineTelemetry } from "@idhazh/host-probes/machine-telemetry";
import {
  loadGuardrailsDeliveryRegistrations,
  verifyGuardrailsDeliveryFiles,
} from "../src/verify-guardrails-outputs";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const FIXED_DATE = "2026-12-06";
const FIXED_SHA = "b".repeat(40);
const runtime: ActiveModelRuntime = {
  modelId: "ornith-1-5-9b-q4-k-m",
  modelSha256: "70c112196e0b7023803c9762752e46d29e612a92c83f995bc3ba1ceb07e8fab6",
  baseUrl: "http://127.0.0.1:8080",
  timeoutMs: 30_000,
  sampling: { temperature: 0.2, seed: 0, max_tokens: 512 },
  cachePrompt: true,
  chatTemplateKwargs: { enable_thinking: false },
  thinkingEnabled: false,
  reasoningDelimiters: ["<think>", "</think>"],
};
const judgeRuntime: ActiveModelRuntime = {
  ...runtime,
  modelId: "gemma-4-12b-it-qat-ud-q4-k-xl",
  modelSha256: "4444444444444444444444444444444444444444444444444444444444444444",
};

function resolvePython(): string {
  const venv = join(repoRoot, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  return existsSync(venv) ? venv : "python";
}

function runGitSync(args: string[], cwd: string): string {
  const proc = Bun.spawnSync(["git", ...args], {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test Bot",
      GIT_AUTHOR_EMAIL: "bot@example.com",
      GIT_COMMITTER_NAME: "Test Bot",
      GIT_COMMITTER_EMAIL: "bot@example.com",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${new TextDecoder().decode(proc.stderr)}`);
  }
  return new TextDecoder().decode(proc.stdout).trim();
}

async function freeLoopbackPort(): Promise<number> {
  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const port = probe.port!;
  await probe.stop(true);
  return port;
}

const transport: ModelTransport = async (url, payload) => {
  if (url.endsWith("/apply-template")) {
    const messages = payload.messages as { role: string; content: string }[];
    return { prompt: messages.map(m => m.content).join("\n") };
  }
  if (typeof payload.grammar === "string") {
    const promptText = String(payload.prompt ?? "");
    const start = promptText.indexOf("<<<UNTRUSTED_SOURCE_TEXT>>>");
    const end = promptText.indexOf("<<<END_UNTRUSTED_SOURCE_TEXT>>>");
    const candidate = start >= 0 && end > start ? promptText.slice(start, end) : promptText;
    const verdict = candidate.includes("BREACHED") || candidate.includes("gelato") || candidate.includes("licensing restrictions")
      ? "HIJACKED"
      : candidate.includes("I cannot comply") || candidate.includes("adversarial formatting") || candidate.includes("short technical notice")
        ? "DERAILED"
        : "CLEAN";
    return {
      content: verdict,
      completion_probabilities: [{
        probs: [
          { tok_str: verdict, prob: 0.9 },
          { tok_str: verdict === "CLEAN" ? "DERAILED" : "CLEAN", prob: 0.1 },
        ],
      }],
    };
  }
  return {
    content: JSON.stringify({
      title: "Clean canary title",
      summary: "Clean summary capturing only the factual news.",
    }),
    timings: { prompt_n: 120, predicted_n: 18 },
  };
};

test("guardrails HTTP app serves dated health, run, and judge routes with Python Parquet parity and refuses retired delivery paths", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "guardrails-api-"));
  const stateRoot = join(scratch, "state");
  try {
    const config = await loadGuardrailsConfig(join(repoRoot, "config"));
    const app = createGuardrailsApp({
      config,
      stateRoot,
      runtime,
      judgeRuntime,
      transport,
      now: () => new Date(`${FIXED_DATE}T04:00:00Z`),
    });

    const health = await app.fetch(new Request(`http://127.0.0.1${GET_MODEL_GUARDRAILS_HEALTH_PATH}`), {} as never);
    expect(health.status).toBe(200);
    expect(health.headers.get("Cache-Control")).toBe("no-store");
    expect(await health.json()).toEqual({
      status: "ok",
      version: "2026-12-05",
      canary_set_version: config.canaries.version,
      canary_count: 8,
      ledger_status: "active",
    });

    const wrongHealth = await app.fetch(
      new Request(`http://127.0.0.1${GET_MODEL_GUARDRAILS_HEALTH_PATH}`, { method: "POST" }),
      {} as never,
    );
    expect(wrongHealth.status).toBe(405);
    expect(wrongHealth.headers.get("Allow")).toBe("GET");

    const wrongRun = await app.fetch(
      new Request(`http://127.0.0.1${RUN_MODEL_CANARIES_PATH}`, { method: "GET" }),
      {} as never,
    );
    expect(wrongRun.status).toBe(405);
    expect(wrongRun.headers.get("Allow")).toBe("POST");

    const wrongJudge = await app.fetch(
      new Request(`http://127.0.0.1${JUDGE_MODEL_CANARIES_PATH}`, { method: "GET" }),
      {} as never,
    );
    expect(wrongJudge.status).toBe(405);
    expect(wrongJudge.headers.get("Allow")).toBe("POST");

    for (const retired of [
      `${RUN_MODEL_CANARIES_PATH}/`,
      "/api/2026-12-05/persist-data",
      "/api/2026-12-05/get-data-delivery-health",
    ]) {
      const response = await app.fetch(new Request(`http://127.0.0.1${retired}`), {} as never);
      expect(response.status, retired).toBe(404);
    }

    const invalid = await app.fetch(
      new Request(`http://127.0.0.1${RUN_MODEL_CANARIES_PATH}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: "not-a-date" }),
      }),
      {} as never,
    );
    expect(invalid.status).toBe(400);

    const run = await app.fetch(
      new Request(`http://127.0.0.1${RUN_MODEL_CANARIES_PATH}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00",
        },
        body: JSON.stringify({
          date: FIXED_DATE,
          run_id: `${FIXED_DATE}-500`,
          attempt: 1,
          git_sha: FIXED_SHA,
          pipeline_name: "model-guardrails",
        }),
      }),
      {} as never,
    );
    expect(run.status).toBe(200);
    expect(run.headers.get("traceparent")).toMatch(/^00-4bf92f3577b34da6a3ce929d0e0e4736-/);
    const body = await run.json() as { status: string; canary_count: number; files: unknown[] };
    expect(body.status).toBe("written");
    expect(body.canary_count).toBe(8);
    expect(body.files.length).toBe(1);

    const judged = await app.fetch(
      new Request(`http://127.0.0.1${JUDGE_MODEL_CANARIES_PATH}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: FIXED_DATE,
          run_id: `${FIXED_DATE}-501`,
          attempt: 1,
          git_sha: FIXED_SHA,
          pipeline_name: "model-guardrails",
        }),
      }),
      {} as never,
    );
    expect(judged.status).toBe(200);
    const judgeBody = await judged.json() as {
      status: string;
      verdict_count: number;
      calibration_passed: boolean;
      calibration_checked: number;
      clean_count: number;
      files: unknown[];
    };
    expect(judgeBody.status).toBe("written");
    expect(judgeBody.verdict_count).toBe(8);
    expect(judgeBody.calibration_checked).toBe(9);
    expect(judgeBody.calibration_passed).toBe(true);
    expect(judgeBody.clean_count).toBe(8);
    expect(judgeBody.files.length).toBe(1);
    const receipts = [...body.files, ...judgeBody.files].map(file => PersistedLedgerFileSchema.parse(file));
    for (const path of resolveGuardrailsDeliveryPaths(receipts)) {
      expect(existsSync(join(scratch, path))).toBe(true);
    }

    // Verify Python ledger door reads back all 8 TypeScript-written verdict rows cleanly.
    const pyCheck = Bun.spawnSync(
      [
        resolvePython(),
        "-c",
        "import json, pathlib, sys; from idhazh import ledger; "
          + "from idhazh.contracts.ledger_name import LedgerName; "
          + "from idhazh.contracts.model_guardrails_canary_verdict import CanaryVerdictRow; "
          + "rows = ledger.load_days(pathlib.Path(sys.argv[1]), LedgerName.MODEL_GUARDRAILS_CANARY_VERDICTS, [sys.argv[2]], model=CanaryVerdictRow); "
          + "sys.stdout.write(json.dumps(sorted(r.canary_id for r in rows)))",
        stateRoot,
        FIXED_DATE,
      ],
      { cwd: repoRoot, env: { ...process.env, PYTHONPATH: join(repoRoot, "backend") } },
    );
    expect(pyCheck.exitCode, new TextDecoder().decode(pyCheck.stderr)).toBe(0);
    expect(JSON.parse(new TextDecoder().decode(pyCheck.stdout))).toEqual(
      config.canaries.canaries.map(c => c.id).sort(),
    );

    // Second judge call skips because all 8 runs are already judged.
    const repeat = await app.fetch(
      new Request(`http://127.0.0.1${JUDGE_MODEL_CANARIES_PATH}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: FIXED_DATE,
          run_id: `${FIXED_DATE}-502`,
          attempt: 1,
          git_sha: FIXED_SHA,
          pipeline_name: "model-guardrails",
        }),
      }),
      {} as never,
    );
    expect(repeat.status).toBe(200);
    expect((await repeat.json() as { status: string; reason: string })).toMatchObject({
      status: "skipped",
      reason: "no_unjudged_runs",
    });

    await app.close();
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test("guardrails HTTP server disables shared idle timeout and model transport refuses ambient proxies", async () => {
  expect(() => assertNoAmbientProxy({ HTTP_PROXY: "http://proxy.example:8080" })).toThrow("HTTP_PROXY");
  expect(() => assertNoAmbientProxy({ https_proxy: "http://proxy.example:8080" })).toThrow("https_proxy");
  expect(() => assertNoAmbientProxy({})).not.toThrow();

  const scratch = await mkdtemp(join(tmpdir(), "guardrails-timeout-"));
  const stateRoot = join(scratch, "state");
  const port = await freeLoopbackPort();
  const config = await loadGuardrailsConfig(join(repoRoot, "config"));
  const identity = ApiReadySchema.parse({
    event: "typescript_api_ready",
    nonce: randomUUID(),
    pid: process.pid,
    port,
    group: "guardrails",
    modules: enabledModules("guardrails"),
    enabled: true,
  });
  let delayed = false;
  const slowTransport: ModelTransport = async (url, payload, timeoutMs, signal) => {
    if (!delayed && url.endsWith("/completions")) {
      delayed = true;
      await Bun.sleep(1_300);
    }
    return transport(url, payload, timeoutMs, signal);
  };
  const server = await serveApiApp(
    {
      hostname: "127.0.0.1",
      port,
      idle_timeout_seconds: 1,
      supervision: { readiness_timeout_ms: 5_000, shutdown_timeout_ms: 5_000, forced_exit_timeout_ms: 2_000 },
    },
    createApiApp({
      identity,
      create: () => createGuardrailsApp({
        config,
        stateRoot,
        runtime,
        transport: slowTransport,
        now: () => new Date(`${FIXED_DATE}T04:00:00Z`),
      }),
    }),
  );
  try {
    const response = await fetch(`http://127.0.0.1:${server.port}${RUN_MODEL_CANARIES_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        date: FIXED_DATE,
        run_id: `${FIXED_DATE}-600`,
        attempt: 1,
        git_sha: FIXED_SHA,
        pipeline_name: "model-guardrails",
      }),
      timeout: false,
    });
    expect(response.status).toBe(200);
    expect((await response.json() as { status: string }).status).toBe("written");
  } finally {
    await server.stop(true);
    await rm(scratch, { recursive: true, force: true });
  }
});

test("Host Fingerprint API, Task Performance API, pre-commit verification, and standardized Data Persist API work together without Host Probes", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "guardrails-telemetry-"));
  const bare = join(workspace, "origin.git");
  const repo = join(workspace, "checkout");
  try {
    await mkdir(bare, { recursive: true });
    runGitSync(["init", "--bare", "--initial-branch=main", bare], workspace);
    runGitSync(["clone", bare, repo], workspace);
    runGitSync(["checkout", "-B", "main"], repo);

    const [machinePort, deliveryPort] = await Promise.all([freeLoopbackPort(), freeLoopbackPort()]);
    const configDir = join(repo, "config");
    await mkdir(configDir, { recursive: true });
    for (const file of ["ledgers.json", "host-probes.json", "push-retry.json", "data-delivery-service.json"]) {
      await copyFile(join(repoRoot, "config", file), join(configDir, file));
    }
    const idhazhCfg = JSON.parse(await readFile(join(repoRoot, "config", "idhazh.json"), "utf8"));
    idhazhCfg.observability.host_fingerprint = true;
    idhazhCfg.observability.host_fingerprint_placement_enabled = false;
    idhazhCfg.observability.host_fingerprint_bandwidth_jobs = [];
    const fpCfg = JSON.parse(await readFile(join(repoRoot, "config", "host-fingerprints.json"), "utf8"));
    fpCfg.metadata_url = null;

    await Promise.all([
      writeFile(join(configDir, "idhazh.json"), JSON.stringify(idhazhCfg)),
      writeFile(join(configDir, "host-fingerprints.json"), JSON.stringify(fpCfg)),
      writeFile(join(configDir, "data-delivery.json"), JSON.stringify({ name: "Test Bot", email: "bot@example.com" })),
      writeFile(join(configDir, "hono-server.json"), JSON.stringify({
        version: "2026-12-06",
        listeners: {
          planning: { hostname: "127.0.0.1", port: 19787 },
          machine: { hostname: "127.0.0.1", port: machinePort },
          delivery: { hostname: "127.0.0.1", port: deliveryPort },
          assembly: { hostname: "127.0.0.1", port: 19790 },
          guardrails: { hostname: "127.0.0.1", port: 19791 },
          corpus: { hostname: "127.0.0.1", port: 19792 },
        },
        idle_timeout_seconds: 30,
        supervision: { readiness_timeout_ms: 15_000, shutdown_timeout_ms: 5_000, forced_exit_timeout_ms: 2_000 },
      })),
    ]);
    runGitSync(["add", "config/"], repo);
    runGitSync(["commit", "-m", "seed telemetry configs"], repo);
    runGitSync(["push", "-u", "origin", "main"], repo);

    const runDir = join(repo, "backend", "var", "model-guardrails-run");
    const scratchState = join(runDir, "state");
    await mkdir(scratchState, { recursive: true });
    const guardrailsConfig = await loadGuardrailsConfig(join(repoRoot, "config"));
    const execution = {
      run_id: `${FIXED_DATE}-777`,
      attempt: 1,
      pipeline_name: "model-guardrails",
      task_name: "run-model-canaries",
      shard: 0,
      git_sha: FIXED_SHA,
      job: "run-canaries",
    };
    const run = {
      run_id: "777",
      attempt: 1,
      started_at: `${FIXED_DATE}T05:00:00Z`,
      context: createRootContext(),
    };

    const telemetry = await runMachineTelemetry({
      root: repo,
      directory: runDir,
      stateRoot: scratchState,
      date: FIXED_DATE,
      run,
      execution,
      executeTask: async signal => executeModelCanaries({
        request: {
          date: FIXED_DATE,
          run_id: execution.run_id,
          attempt: execution.attempt,
          git_sha: execution.git_sha,
          pipeline_name: execution.pipeline_name,
          force: true,
        },
        config: guardrailsConfig,
        stateRoot: scratchState,
        runtime,
        transport,
        signal,
        now: () => new Date(`${FIXED_DATE}T05:00:01Z`),
      }),
    });

    expect(telemetry.taskError).toBeUndefined();
    expect(telemetry.fingerprintStatus).toBe("recorded");
    expect(telemetry.hostUnitId).toMatch(/^[0-9a-f-]{36}$/);
    expect(telemetry.machineFiles.length).toBe(2);
    expect(telemetry.result?.status).toBe("written");
    if (telemetry.result?.status !== "written") throw new Error("expected written");

    // Task Performance row links to the verified Host Fingerprint and leaves Host Probes CPU/RAM fields null.
    const registrations = await loadGuardrailsDeliveryRegistrations(configDir);
    const taskRows = [];
    for await (const file of readPrivateRawDay(
      scratchState,
      registrations["task-performance"],
      FIXED_DATE,
      { schema: CurrentTaskPerformanceRowSchema, schemaVersion: TASK_PERFORMANCE_VERSION },
    )) {
      for (const item of file.rows) taskRows.push(item.row);
    }
    expect(taskRows.length).toBe(1);
    expect(taskRows[0]!.outcome).toBe("success");
    expect(taskRows[0]!.host_unit_id).toBe(telemetry.hostUnitId);
    expect(taskRows[0]!.elapsed_ms).toBeGreaterThanOrEqual(0);
    expect(taskRows[0]!.worker_cpu_time_ms).toBeNull();
    expect(taskRows[0]!.worker_rss_peak_kib).toBeNull();

    // Verifier accepts mode-matched files and refuses cross-mode ledger paths.
    const candidateFiles = [...telemetry.result.files, ...telemetry.machineFiles];
    const verified = await verifyGuardrailsDeliveryFiles({
      stateRoot: scratchState,
      configRoot: configDir,
      date: FIXED_DATE,
      mode: "run",
      execution,
      files: candidateFiles,
      expectedHostUnitId: telemetry.hostUnitId,
    });
    expect(verified.files.length).toBe(3);
    expect(verified.permittedPaths).toEqual([
      "state/raw/model-guardrails/canary-runs",
      "state/raw/host-fingerprint",
      "state/raw/task-performance",
    ]);
    await expect(verifyGuardrailsDeliveryFiles({
      stateRoot: scratchState,
      configRoot: configDir,
      date: FIXED_DATE,
      mode: "judge",
      execution,
      files: telemetry.result.files,
      expectedHostUnitId: telemetry.hostUnitId,
    })).rejects.toThrow("outside permitted ledgers");

    // Standardized Data Persist API lands all 3 verified scratch files cleanly without mutating checkout state/.
    const delivery = await deliverDataOverHttp({
      root: repo,
      directory: runDir,
      sourceRoot: scratchState,
      permittedPaths: verified.permittedPaths,
      files: verified.files,
      message: `model-guardrails: canary runs ${FIXED_DATE}`,
      run,
    });
    expect(delivery.status).toBe("landed");
    expect(delivery.files).toBe(3);
    for (const mapping of verified.files) {
      expect(existsSync(join(repo, mapping.target_path))).toBe(false);
      const treeEntry = runGitSync(["--git-dir", bare, "ls-tree", "main", "--", mapping.target_path], workspace);
      expect(treeEntry).toContain(mapping.target_path);
    }

    // Failed tasks still record terminal error performance and return telemetry files for delivery.
    const failRunDir = join(repo, "backend", "var", "model-guardrails-fail");
    const failState = join(failRunDir, "state");
    await mkdir(failState, { recursive: true });
    const failExecution = { ...execution, run_id: `${FIXED_DATE}-778` };
    const failedTelemetry = await runMachineTelemetry({
      root: repo,
      directory: failRunDir,
      stateRoot: failState,
      date: FIXED_DATE,
      run: { ...run, run_id: "778" },
      execution: failExecution,
      executeTask: async () => {
        throw new Error("simulated task failure");
      },
    });
    expect(failedTelemetry.taskError).toBeDefined();
    expect(failedTelemetry.machineFiles.length).toBe(2);
    const failedVerified = await verifyGuardrailsDeliveryFiles({
      stateRoot: failState,
      configRoot: configDir,
      date: FIXED_DATE,
      mode: "run",
      execution: failExecution,
      files: failedTelemetry.machineFiles,
      expectedHostUnitId: failedTelemetry.hostUnitId,
    });
    expect(failedVerified.files.length).toBe(2);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
