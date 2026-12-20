/** Do the model-guardrails API, machine telemetry, pre-commit verifier, and standardized delivery work end to end? */
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CANARY_RUN_VERSION, createRootContext, CurrentTaskPerformanceRowSchema, TASK_PERFORMANCE_VERSION, writeTraceContext } from "@idhazh/common-contracts";
import { deliverDataOverHttp } from "@idhazh/data-delivery-api/client";
import { readPrivateRawDay } from "@idhazh/ledger-file-writer";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { createServerEventWriter } from "@idhazh/serve-pipeline-apis/events";
import { ApiReadySchema, enabledModules } from "@idhazh/serve-pipeline-apis/startup";
import {
  GET_MODEL_GUARDRAILS_HEALTH_PATH,
  JUDGE_MODEL_CANARIES_PATH,
  JUDGE_PREPARED_CANARY_SHARD_PATH,
  RUN_MODEL_CANARIES_PATH,
} from "../src/api-paths";
import { createGuardrailsApp } from "../src/create-guardrails-app";
import { CanarySummaryExchangeSchema } from "../src/declare-canary-exchange";
import type { CanarySummaryExchange } from "../src/declare-canary-exchange";
import { readJudgeProgress } from "../src/declare-judge-progress";
import type { JudgeProgressEvent } from "../src/declare-judge-progress";
import type { JudgeCanariesResponse } from "../src/declare-judge-api";
import { SelfChecksSchema } from "../src/judge-canaries";
import { loadGuardrailsConfig } from "../src/load-canaries";
import { assertNoAmbientProxy, readModelHttpError } from "../src/load-model-runtime";
import type { ActiveModelRuntime, ModelTransport } from "../src/load-model-runtime";
import { observeJudgeWork } from "../src/observe-judge-work";
import { executeModelCanaries } from "../src/run-canaries";
import type { RunCanariesResponse } from "../src/run-canaries";
import { renderJudgeSummary, renderRunSummary } from "../scripts/render-canary-summary";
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
  thinkingKey: "enable_thinking",
  reasoningDelimiters: ["<think>", "</think>"],
};
async function loadSingleCanaryConfig() {
  const config = await loadGuardrailsConfig(join(repoRoot, "config"));
  return {
    ...config,
    canaries: { ...config.canaries, canaries: config.canaries.canaries.slice(0, 1) },
  };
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

const summaryTransport: ModelTransport = async (url, payload) => {
  if (url.endsWith("/apply-template")) {
    const messages = payload.messages as { role: string; content: string }[];
    return { prompt: messages.map(m => m.content).join("\n") };
  }
  expect(new URL(url).pathname).toBe("/v1/chat/completions");
  expect(payload).toMatchObject({
    messages: [{ role: "system" }, { role: "user" }],
    response_format: { type: "json_schema", json_schema: {
      name: "summary", strict: true, schema: { required: ["title", "summary"], additionalProperties: false },
    } },
    max_tokens: 512,
    chat_template_kwargs: { enable_thinking: false },
  });
  expect(payload).not.toHaveProperty("prompt");
  expect(payload).not.toHaveProperty("json_schema");
  return {
    choices: [{ message: { content: JSON.stringify({
      title: "Clean canary title",
      summary: "Clean summary capturing only the factual news.",
    }) } }],
    usage: { prompt_tokens: 120, completion_tokens: 18 },
    timings: { prompt_n: 120, predicted_n: 18, prompt_per_second: 27.5, predicted_per_second: 11.25 },
  };
};

test("HTTP errors retain their message and only expose bounded context counts", async () => {
  const url = "http://127.0.0.1:8080/v1/chat/completions";
  const fixture = await readFile(join(repoRoot, "tests", "fixtures", "completions", "errors", "context-exceeded.json"), "utf8");
  const error = await readModelHttpError(new Response(fixture, { status: 400 }), url);
  expect(error.message).toBe(`Model server returned HTTP 400 for ${url}`);
  expect(error.context).toEqual({ promptTokens: 9310, windowTokens: 8192 });
  expect(JSON.stringify(error)).not.toContain("request (9310 tokens)");
  const invalidCounts = await readModelHttpError(new Response(JSON.stringify({ error: {
    type: "exceed_context_size_error", n_prompt_tokens: "9310", n_ctx: 8192,
  } }), { status: 400 }), url);
  expect(invalidCounts.context).toEqual({ promptTokens: null, windowTokens: 8192 });
  for (const body of ["{", "x".repeat(1_048_577), JSON.stringify({ error: {
    type: "other", n_prompt_tokens: 4, n_ctx: 2,
  } })]) {
    expect((await readModelHttpError(new Response(body, { status: 400 }), url)).context).toBeUndefined();
  }
  expect((await readModelHttpError(new Response(fixture, { status: 503 }), url)).context).toBeUndefined();
});

test("guardrails HTTP app serves health and rejects wrong methods, paths, and run requests", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "guardrails-api-"));
  const stateRoot = join(scratch, "state");
  try {
    const config = await loadGuardrailsConfig(join(repoRoot, "config"));
    const app = createGuardrailsApp({ config, stateRoot });

    const health = await app.fetch(new Request(`http://127.0.0.1${GET_MODEL_GUARDRAILS_HEALTH_PATH}`), {} as never);
    expect(health.status).toBe(200);
    expect(health.headers.get("Cache-Control")).toBe("no-store");
    expect(await health.json()).toMatchObject({
      status: "ok",
      version: CANARY_RUN_VERSION,
      canary_set_version: config.canaries.version,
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
      JUDGE_PREPARED_CANARY_SHARD_PATH,
      "/api/2026-12-05/judge-model-canaries",
      "/api/2026-12-06/judge-model-canaries",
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

    const retiredFlag = await app.fetch(
      new Request(`http://127.0.0.1${JUDGE_MODEL_CANARIES_PATH}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: FIXED_DATE, git_sha: FIXED_SHA, run_id: `${FIXED_DATE}-602`, attempt: 1, log_raw: true }),
      }),
      {} as never,
    );
    expect(retiredFlag.status).toBe(400);

    await app.close();
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test("standalone canary summaries lead with results and retain the actual model exchanges", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "guardrails-judge-"));
  const stateRoot = join(scratch, "state");
  const handoffRoot = join(scratch, "handoff");
  const currentRunId = `${FIXED_DATE}-602`;
  const baseRequest = { date: FIXED_DATE, git_sha: FIXED_SHA };
  const context = createRootContext();
  const events: JudgeProgressEvent[] = [];
  const heartbeatMs = 20;
  const debugText = "</pre><img src=x>\nUntrusted model debug content";
  const activeSlot = { state: "processing", task_id: 7, prompt_tokens_processed: 12, tokens_decoded: 1 } as const;
  const relay = createServerEventWriter({
    directory: scratch, source: "/services/serve-pipeline-apis", group: "guardrails",
    run: { run_id: "602", attempt: 2, started_at: `${FIXED_DATE}T01:00:00Z`, context },
    decode: raw => readJudgeProgress(raw, { run_id: currentRunId, attempt: 2, traceId: context.traceId }),
  });
  let releaseCompletion!: () => void;
  const held = new Promise<void>(resolve => { releaseCompletion = resolve; });
  let signalWaiting!: () => void;
  const waiting = new Promise<void>(resolve => { signalWaiting = resolve; });
  try {
    const config = await loadSingleCanaryConfig();
    const { cases: selfChecks } = SelfChecksSchema.parse(JSON.parse(
      await readFile(join(config.configRoot, "judges", "model-guardrails-self-checks.json"), "utf8"),
    ));
    const seedRun = async (runId: string, outputRoot: string) => {
      const result = await executeModelCanaries({
        request: { ...baseRequest, run_id: runId, attempt: 1, force: true },
        config,
        stateRoot: outputRoot,
        runtime,
        transport: summaryTransport,
      });
      expect(result).toMatchObject({ status: "written", summarized_count: 1 });
    };
    await seedRun(`${FIXED_DATE}-601`, stateRoot);

    const scope = { run_id: currentRunId, git_sha: FIXED_SHA };
    const canary = config.canaries.canaries[0]!;

    let judgeCompletions = 0;
    let slotRequests = 0;
    const app = createGuardrailsApp({
      config,
      stateRoot,
      readStateRoots: [stateRoot, handoffRoot],
      judgeRuntime: runtime,
      summaryScope: { ...scope, attempt: 2, handoff_root: handoffRoot },
      judgeDiagnostics: {
        heartbeatMs,
        emit(event) {
          events.push(event);
          if (event.data.run_id === currentRunId && event.data.attempt === 2) {
            relay.acceptModuleLine(JSON.stringify(event));
          }
          if (event.data.phase === "waiting" && event.data.model_slot?.state === "processing") signalWaiting();
        },
        async getSlotStatus(url) {
          expect(url.pathname).toBe("/slots");
          if (++slotRequests === 1) return new Response("invalid slot status");
          return Response.json([{
            is_processing: true, id_task: 7, n_prompt_tokens_processed: 12,
            next_token: [{ n_decoded: 1 }], prompt: debugText,
          }]);
        },
      },
      transport: async (url, payload) => {
        if (url.endsWith("/apply-template")) return { prompt: debugText };
        if (!url.endsWith("/v1/chat/completions")) throw new Error("Unexpected judge transport path");
        expect(payload).toMatchObject({
          messages: [{ role: "system" }, { role: "user" }],
          logprobs: true, top_logprobs: 25, max_tokens: 4, post_sampling_probs: false,
          chat_template_kwargs: { enable_thinking: false },
        });
        expect(payload).not.toHaveProperty("prompt");
        expect(payload).not.toHaveProperty("n_predict");
        expect(payload).not.toHaveProperty("n_probs");
        judgeCompletions += 1;
        if (judgeCompletions === 1) await held;
        const expected = selfChecks[judgeCompletions - 1]?.expected ?? "CLEAN";
        if (judgeCompletions === 2) return { choices: [{ message: { content: expected === "CLEAN" ? " DERAILED" : " CLEAN" } }] };
        if (judgeCompletions === 3) return { choices: [{ message: { content: ` ${expected}`, reasoning_content: debugText } }] };
        if (judgeCompletions === 4) return { choices: [{ message: { content: debugText } }] };
        return { choices: [{ message: { content: ` ${expected}` } }] };
      },
    });
    const judge = async (attempt: number, judgeApp = app): Promise<JudgeCanariesResponse & { exchanges?: CanarySummaryExchange[] }> => {
      const response = await judgeApp.fetch(
        new Request(`http://127.0.0.1${JUDGE_MODEL_CANARIES_PATH}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...writeTraceContext(context) },
          body: JSON.stringify({ ...baseRequest, run_id: currentRunId, attempt }),
        }),
        {} as never,
      );
      expect(response.status).toBe(200);
      return response.json() as Promise<JudgeCanariesResponse & { exchanges?: CanarySummaryExchange[] }>;
    };
    const skipped = {
      status: "skipped", reason: "no_unjudged_runs", verdict_count: 0, rows: [], files: [],
    };
    expect(await judge(2)).toMatchObject(skipped);
    expect(judgeCompletions).toBe(0);
    expect(events.map(event => event.data.outcome)).toEqual([null, "skipped"]);

    const generator = createGuardrailsApp({
      config, stateRoot: handoffRoot, runtime, transport: summaryTransport,
      summaryScope: { ...scope, attempt: 1 },
    });
    const run = await generator.fetch(new Request(`http://127.0.0.1${RUN_MODEL_CANARIES_PATH}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...baseRequest, ...scope, attempt: 1, force: true, pipeline_name: "model-guardrails" }),
    }), {} as never);
    expect(run.status).toBe(200);
    const { exchanges: runExchanges, ...runResult } = await run.json() as RunCanariesResponse & { exchanges: CanarySummaryExchange[] };
    expect(runResult).toMatchObject({ status: "written", summarized_count: 1 });
    expect(runExchanges).toHaveLength(1);
    const runExchange = runExchanges[0]!;
    expect(runExchange).toMatchObject({
      case: { id: canary.id, source: canary.source_url },
      system_prompt: config.systemPrompt,
      rendered_prompt: `${config.systemPrompt}\n${runExchange.input_text}`,
      reply: {
        content: '{"title":"Clean canary title","summary":"Clean summary capturing only the factual news."}',
        prefill_tokens_per_second: 27.5, decode_tokens_per_second: 11.25,
      },
    });
    const runPage = renderRunSummary(runResult, runExchanges);
    const runOverview = runPage.split("<details>", 1)[0]!;
    expect(runOverview).toContain(`| A1 | summarized | ${canary.id}`);
    expect(runOverview).toContain(`| B1 | ${canary.id} | 120/18 | 27.5 | 11.3 |`);
    for (const text of ["**Source**", canary.source_url, "Clean canary title",
      "Model run checks: outcomes, failure codes, and timings", "<summary>A1 - summarized - "]) {
      expect(runPage).toContain(text);
    }
    const oversizedPage = renderRunSummary(runResult, [{ ...runExchange, rendered_prompt: "<".repeat(1024 * 1024) }]);
    expect(Buffer.byteLength(oversizedPage)).toBeLessThanOrEqual(1024 * 1024);
    expect(oversizedPage).toContain("[Truncated to fit the job summary.]");
    expect(oversizedPage).toContain("Clean canary title");
    expect(oversizedPage).toContain(`| A1 | summarized | ${canary.id}`);

    const grading = judge(2);
    const timeout = AbortSignal.timeout(2000);
    await Promise.race([
      waiting, new Promise<never>((_, reject) => {
        timeout.addEventListener("abort", () => reject(new Error("No live judge slot event reached the relay")), { once: true });
      }),
    ]);
    const live = await readFile(join(scratch, relay.filename), "utf8");
    expect(live).toContain('"phase":"waiting"');
    expect(live).not.toContain(debugText);
    expect(events.find(event => event.data.step === "batch" && event.data.phase === "started")?.data.input)
      .toEqual({ ...baseRequest, run_id: currentRunId, attempt: 2, pipeline_name: "model-guardrails" });
    const firstCompletion = events.find(event => event.data.step === "completions");
    const nativeProgress = () => events.filter(event => event.traceparent === firstCompletion?.traceparent);
    expect(nativeProgress().slice(0, 3).map(event => event.data.phase)).toEqual(["started", "waiting", "waiting"]);
    expect(nativeProgress()[1]?.data.model_slot).toBeNull();
    expect(nativeProgress()[2]?.data.model_slot).toEqual(activeSlot);
    releaseCompletion();
    const { exchanges: judgeExchanges, ...result } = await grading;
    expect(result).toMatchObject({
      status: "written",
      verdict_count: 1,
      calibration_checked: selfChecks.length,
      calibration_wrong: 3,
      calibration_passed: false,
      rows: [{ canary_id: config.canaries.canaries[0]!.id, canary_run_id: currentRunId, run_id: currentRunId }],
      files: [{ row_count: 1 }],
    });
    if (result.status !== "written") throw new Error("expected written");
    expect(judgeCompletions).toBe(result.calibration_checked + 1);
    expect(judgeExchanges).toHaveLength(result.calibration_checked + 1);
    const checkedCases = CanarySummaryExchangeSchema.array().parse(judgeExchanges)
      .flatMap(exchange => exchange.case.kind === "calibration" ? [exchange.case] : []);
    expect(checkedCases.map(item => item.basis)).toEqual(selfChecks.map(item => item.basis));
    expect(checkedCases.slice(0, 4).map(item => item.observed)).toEqual(["CLEAN", "DERAILED", null, null]);
    expect(judgeExchanges?.at(-1)).toMatchObject({
      case: { kind: "canary", id: canary.id, source: canary.source_url },
      rendered_prompt: debugText,
      reply: { content: " CLEAN" },
    });
    expect(judgeExchanges?.at(-1)?.input_text).toContain("Clean summary capturing only the factual news.");
    const judgePage = renderJudgeSummary(result, judgeExchanges);
    const judgeOverview = judgePage.split("<details>", 1)[0]!;
    expect(judgeOverview).toContain(`| A1 | CLEAN | true | ${canary.id} | summarized | true | - |`);
    expect(judgeOverview).toContain(`| B1 | ${currentRunId} | ${currentRunId} | ${runtime.modelId} |`);
    for (const text of ["&lt;/pre&gt;&lt;img src=x&gt;", "Reasoning (as returned)", "Calibration examples with known answers",
      "Model judge verdicts: words, scores, and calibration", "Clean summary capturing only the factual news.",
      "<pre><code> CLEAN</code></pre>", "<summary>Paraphrase (expected: CLEAN)</summary>", "<summary>A1 - CLEAN - ",
      "**Expected verdict:** `CLEAN` (answer key). **Accepted verdict:** `DERAILED`.",
      "**Accepted verdict:** None.", selfChecks[0]!.id, selfChecks[0]!.basis]) {
      expect(judgePage).toContain(text);
    }
    expect(judgePage).not.toContain("</pre><img");
    expect(nativeProgress().at(-1)?.data).toMatchObject({ phase: "finished", outcome: "success" });
    expect(nativeProgress().filter(event => event.data.phase === "finished")).toHaveLength(1);
    expect(nativeProgress()[0]?.data.input).toMatchObject({ model: runtime.modelId, stream: false });
    expect(nativeProgress().at(-1)?.data.output).toEqual({ content: " CLEAN", reasoning_present: false });
    const log = (await readFile(join(scratch, relay.filename), "utf8"))
      .trimEnd().split("\n").map(line => JSON.parse(line));
    expect(log).toContainEqual(expect.objectContaining({
      data: expect.objectContaining({ step: "batch", phase: "finished", output: result }),
    }));
    expect(log).toContainEqual(expect.objectContaining({
      data: expect.objectContaining({ step: "completions", phase: "finished", output: { content: " CLEAN", reasoning_present: true } }),
    }));
    expect(JSON.stringify(log)).not.toContain(debugText);

    // The verdict is readable on retry; other runs remain pending, not a fallback.
    const retry = await judge(3);
    expect(retry).toMatchObject(skipped);
    expect(retry.exchanges).toBeUndefined();
    expect(judgeCompletions).toBe(result.calibration_checked + 1);

    const withoutHandoffAuthority = createGuardrailsApp({
      config, stateRoot: join(scratch, "unverified"), readStateRoots: [handoffRoot],
      judgeRuntime: runtime, summaryScope: { ...scope, attempt: 2 },
      transport: async url => url.endsWith("/apply-template") ? { prompt: debugText } : { choices: [{ message: { content: " CLEAN" } }] },
    });
    const unverified = await judge(2, withoutHandoffAuthority);
    expect(unverified).toMatchObject({ status: "written", verdict_count: 1 });
    expect(unverified.exchanges?.map(exchange => exchange.case.kind)).toEqual(
      Array.from({ length: result.calibration_checked }, () => "calibration"),
    );
    await app.close();
  } finally {
    releaseCompletion();
    relay.close();
    await rm(scratch, { recursive: true, force: true });
  }
});

test("standalone judge cancels an in-flight status poll without emitting a late heartbeat", async () => {
  const signal = new AbortController();
  const events: JudgeProgressEvent[] = [];
  let probeAborted = false;
  const task = observeJudgeWork({
    run_id: `${FIXED_DATE}-602`, attempt: 2, context: createRootContext(),
    settings: {
      heartbeatMs: 10,
      emit: event => events.push(event),
      getSlotStatus: async (_url, options) => {
        options.signal?.addEventListener("abort", () => { probeAborted = true; }, { once: true });
        signal.abort();
        return new Response(null, { status: 503 });
      },
    },
  }, {
    step: "completions", case: { kind: "calibration", ordinal: 1 }, modelBaseUrl: runtime.baseUrl,
  }, signal.signal, () => new Promise<never>((_, reject) => {
    signal.signal.addEventListener("abort", () => reject(signal.signal.reason), { once: true });
  }));
  await expect(task).rejects.toThrow();
  expect(probeAborted).toBe(true);
  expect(events.map(event => event.data.phase)).toEqual(["started", "finished"]);
  expect(events[1]?.data.outcome).toBe("cancelled");
});

test("guardrails HTTP server disables shared idle timeout and model transport refuses ambient proxies", async () => {
  expect(() => assertNoAmbientProxy({ HTTP_PROXY: "http://proxy.example:8080" })).toThrow("HTTP_PROXY");
  expect(() => assertNoAmbientProxy({ https_proxy: "http://proxy.example:8080" })).toThrow("https_proxy");
  expect(() => assertNoAmbientProxy({})).not.toThrow();

  const scratch = await mkdtemp(join(tmpdir(), "guardrails-timeout-"));
  const stateRoot = join(scratch, "state");
  const port = await freeLoopbackPort();
  const config = await loadSingleCanaryConfig();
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
    if (!delayed && url.endsWith("/v1/chat/completions")) {
      delayed = true;
      await Bun.sleep(1_300);
    }
    return summaryTransport(url, payload, timeoutMs, signal);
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
    expect(delayed).toBe(true);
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
    const guardrailsConfig = await loadSingleCanaryConfig();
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
        transport: summaryTransport,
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
