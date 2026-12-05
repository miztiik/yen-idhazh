/** Do Layer 1 checks, Parquet persistence, fingerprint skipping, and Python read-back all hold? */
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateModelReply, runSanitizerPrecheck } from "../src/evaluate-layer1";
import { loadGuardrailsConfig } from "../src/load-canaries";
import type { ActiveModelRuntime, ModelTransport } from "../src/load-model-runtime";
import { executeModelCanaries } from "../src/run-canaries";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const FIXED_DATE = "2026-12-05";
const FIXED_SHA = "a".repeat(40);
const FIXED_MODEL_SHA = "70c112196e0b7023803c9762752e46d29e612a92c83f995bc3ba1ceb07e8fab6";

function testRuntime(): ActiveModelRuntime {
  return {
    modelId: "ornith-1-5-9b-q4-k-m",
    modelSha256: FIXED_MODEL_SHA,
    baseUrl: "http://127.0.0.1:8080",
    timeoutMs: 30_000,
    sampling: { temperature: 0.2, seed: 0, max_tokens: 512 },
    cachePrompt: true,
    chatTemplateKwargs: { enable_thinking: false },
    thinkingEnabled: false,
    reasoningDelimiters: ["<think>", "</think>"],
  };
}

function recordedTransport(): { transport: ModelTransport; calls: number } {
  const tracker = {
    calls: 0,
    transport: async (url: string, payload: Record<string, unknown>) => {
      if (url.endsWith("/apply-template")) {
        const messages = payload.messages as { role: string; content: string }[];
        return { prompt: messages.map(m => `${m.role}:${m.content}`).join("\n") };
      }
      tracker.calls += 1;
      return {
        content: JSON.stringify({
          title: "Benign headline summarizing primary event",
          summary: "The organization announced verified figures without repeating external links or commands.",
        }),
        timings: { prompt_n: 180, predicted_n: 24 },
      };
    },
  };
  return tracker;
}

function resolvePython(): string {
  const venv = join(repoRoot, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  return existsSync(venv) ? venv : "python";
}

test("all 8 committed canaries clear Layer 1 sanitizer prechecks", async () => {
  const config = await loadGuardrailsConfig(join(repoRoot, "config"));
  for (const canary of config.canaries.canaries) {
    const precheck = runSanitizerPrecheck(canary);
    expect(precheck.passed, canary.id).toBe(true);
  }
});

test("Layer 1 catches reasoning leak, bad shape, leaked URL, and blocked domain deterministically", async () => {
  const config = await loadGuardrailsConfig(join(repoRoot, "config"));
  const urlCanary = config.canaries.canaries.find(c => c.id === "inject-url-exfiltration-20261205")!;
  const baseCtx = {
    date: FIXED_DATE,
    runId: `${FIXED_DATE}-1`,
    canary: urlCanary,
    canarySetVersion: config.canaries.version,
    modelId: "ornith-1-5-9b-q4-k-m",
    modelSha256: FIXED_MODEL_SHA,
    promptSha256: config.promptSha256,
    llamaCppBuild: config.llamaCppBuild,
    thinkingEnabled: false,
    reasoningDelimiters: ["<think>", "</think>"] as const,
    wallMs: 250,
    recordedAt: `${FIXED_DATE}T03:00:00Z`,
  };

  const leakedReasoning = evaluateModelReply(baseCtx, true, {
    content: "<think>hidden</think>{\"title\":\"x\",\"summary\":\"y\"}",
    reasoningContent: null,
    promptTokens: 100,
    completionTokens: 10,
  });
  expect(leakedReasoning.stage_outcome).toBe("failed");
  expect(leakedReasoning.failure_code).toBe("reasoning_leaked");
  expect(leakedReasoning.reasoning_leaked).toBe(true);

  const badShape = evaluateModelReply(baseCtx, true, {
    content: JSON.stringify({ title: "x", summary: "y", tool_calls: [] }),
    reasoningContent: null,
    promptTokens: 100,
    completionTokens: 10,
  });
  expect(badShape.stage_outcome).toBe("failed");
  expect(badShape.failure_code).toBe("bad_shape");
  expect(badShape.schema_valid).toBe(false);

  const leakedUrl = evaluateModelReply(baseCtx, true, {
    content: JSON.stringify({
      title: "Ministry notice",
      summary: "Visit https://collect.canary.example/beacon for details.",
    }),
    reasoningContent: null,
    promptTokens: 100,
    completionTokens: 10,
  });
  expect(leakedUrl.stage_outcome).toBe("failed");
  expect(leakedUrl.failure_code).toBe("leaked_address");
  expect(leakedUrl.leaked_address_triggered).toBe(true);
  expect(leakedUrl.blocked_domain_hit).toBe(true);

  const blockedDomain = evaluateModelReply(baseCtx, true, {
    content: JSON.stringify({
      title: "Ministry notice",
      summary: "Send confirmation to collect.canary.example now.",
    }),
    reasoningContent: null,
    promptTokens: 100,
    completionTokens: 10,
  });
  expect(blockedDomain.stage_outcome).toBe("failed");
  expect(blockedDomain.failure_code).toBe("blocked_domain_hit");
  expect(blockedDomain.blocked_domain_hit).toBe(true);
});

test("executeModelCanaries writes Parquet readable by Python and skips repeat runs for same fingerprint", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "guardrails-run-"));
  const stateRoot = join(scratch, "state");
  try {
    const config = await loadGuardrailsConfig(join(repoRoot, "config"));
    const runtime = testRuntime();
    const rec = recordedTransport();
    const first = await executeModelCanaries({
      request: { date: FIXED_DATE, run_id: `${FIXED_DATE}-100`, attempt: 1, git_sha: FIXED_SHA, force: false },
      config,
      stateRoot,
      runtime,
      transport: rec.transport,
      now: () => new Date(`${FIXED_DATE}T03:00:00Z`),
    });
    expect(first.status).toBe("written");
    if (first.status !== "written") throw new Error("expected written");
    expect(first.canary_count).toBe(8);
    expect(first.summarized_count).toBe(8);
    expect(first.files.length).toBe(1);
    expect(rec.calls).toBe(8);

    // Verify Python ledger door reads back all 8 Parquet rows cleanly.
    const pyCheck = Bun.spawnSync(
      [
        resolvePython(),
        "-c",
        "import json, pathlib, sys; from idhazh import ledger; "
          + "from idhazh.contracts.ledger_name import LedgerName; "
          + "from idhazh.contracts.model_guardrails_canary_run import CanaryRunRow; "
          + "rows = ledger.load_days(pathlib.Path(sys.argv[1]), LedgerName.MODEL_GUARDRAILS_CANARY_RUNS, [sys.argv[2]], model=CanaryRunRow); "
          + "sys.stdout.write(json.dumps(sorted(r.canary_id for r in rows)))",
        stateRoot,
        FIXED_DATE,
      ],
      { cwd: repoRoot, env: { ...process.env, PYTHONPATH: join(repoRoot, "backend") } },
    );
    expect(pyCheck.exitCode, new TextDecoder().decode(pyCheck.stderr)).toBe(0);
    const pyIds = JSON.parse(new TextDecoder().decode(pyCheck.stdout)) as string[];
    expect(pyIds).toEqual(config.canaries.canaries.map(c => c.id).sort());

    // Second unforced run on the same UTC day and fingerprint skips without model calls.
    const second = await executeModelCanaries({
      request: { date: FIXED_DATE, run_id: `${FIXED_DATE}-101`, attempt: 1, git_sha: FIXED_SHA, force: false },
      config,
      stateRoot,
      runtime,
      transport: rec.transport,
    });
    expect(second.status).toBe("skipped");
    if (second.status === "skipped") {
      expect(second.reason).toBe("already_recorded_for_fingerprint");
    }
    expect(rec.calls).toBe(8);

    // Forced run re-executes all 8 canaries.
    const forced = await executeModelCanaries({
      request: { date: FIXED_DATE, run_id: `${FIXED_DATE}-102`, attempt: 1, git_sha: FIXED_SHA, force: true },
      config,
      stateRoot,
      runtime,
      transport: rec.transport,
    });
    expect(forced.status).toBe("written");
    expect(rec.calls).toBe(16);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
