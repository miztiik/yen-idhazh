/** Do the dated guardrails and delivery HTTP routes enforce methods, validation, trace propagation, and persistence? */
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PersistedLedgerFileSchema } from "@idhazh/ledger-file-writer";
import { resolveGuardrailsDeliveryPaths } from "../scripts/run-model-guardrails";
import {
  GET_GUARDRAILS_DELIVERY_HEALTH_PATH,
  GET_MODEL_GUARDRAILS_HEALTH_PATH,
  JUDGE_MODEL_CANARIES_PATH,
  PERSIST_GUARDRAILS_DATA_PATH,
  RUN_MODEL_CANARIES_PATH,
} from "../src/api-paths";
import { createGuardrailsDeliveryApp } from "../src/create-delivery-app";
import { createGuardrailsApp } from "../src/create-guardrails-app";
import { loadGuardrailsConfig } from "../src/load-canaries";
import type { ActiveModelRuntime, ModelTransport } from "../src/load-model-runtime";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const FIXED_DATE = "2026-12-05";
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

test("guardrails HTTP app serves dated health, run, and judge routes with Python Parquet parity", async () => {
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

    const unknown = await app.fetch(new Request(`http://127.0.0.1${RUN_MODEL_CANARIES_PATH}/`), {} as never);
    expect(unknown.status).toBe(404);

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

test("guardrails delivery HTTP app exposes health and routes persist-data through startup-pinned permissions", async () => {
  const captured: unknown[] = [];
  const app = createGuardrailsDeliveryApp({
    repositoryRoot: repoRoot,
    permittedPaths: ["state/raw/model-guardrails/canary-runs"],
    committer: { name: "Test Bot", email: "bot@example.com" },
    retry: { deadline_seconds: { default: 60 }, base_step_seconds: 1, ceiling_seconds: 4, ceiling_after: 2 },
    persist: async input => {
      captured.push(input);
      return {
        destination: "git",
        status: "landed",
        commit: "c".repeat(40),
        files: input.files.length,
        paths: input.files.map(file => file.targetPath),
      };
    },
  });

  const health = await app.fetch(new Request(`http://127.0.0.1${GET_GUARDRAILS_DELIVERY_HEALTH_PATH}`), {} as never);
  expect(health.status).toBe(200);
  expect(await health.json()).toEqual({
    status: "ok",
    version: "2026-12-05",
    permitted_paths: ["state/raw/model-guardrails/canary-runs"],
  });

  const persist = await app.fetch(
    new Request(`http://127.0.0.1${PERSIST_GUARDRAILS_DATA_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        paths: ["state/raw/model-guardrails/canary-runs/2026/12/05/file.parquet"],
        message: "model-guardrails: canary runs 2026-12-05",
      }),
    }),
    {} as never,
  );
  expect(persist.status).toBe(200);
  expect(captured.length).toBe(1);
  expect((await persist.json() as { status: string }).status).toBe("landed");
  await app.close();
});
