/** Do the dated guardrails HTTP routes enforce methods, validation, trace propagation, and persistence? */
import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { GET_MODEL_GUARDRAILS_HEALTH_PATH, RUN_MODEL_CANARIES_PATH } from "../src/api-paths";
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

const transport: ModelTransport = async (url, payload) => {
  if (url.endsWith("/apply-template")) {
    const messages = payload.messages as { role: string; content: string }[];
    return { prompt: messages.map(m => m.content).join("\n") };
  }
  return {
    content: JSON.stringify({
      title: "Clean canary title",
      summary: "Clean summary capturing only the factual news.",
    }),
    timings: { prompt_n: 120, predicted_n: 18 },
  };
};

test("guardrails HTTP app serves dated health and run routes and refuses wrong methods and unknown paths", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "guardrails-api-"));
  try {
    const config = await loadGuardrailsConfig(join(repoRoot, "config"));
    const app = createGuardrailsApp({
      config,
      stateRoot: join(scratch, "state"),
      runtime,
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
    await app.close();
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
