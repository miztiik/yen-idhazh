/** Prove that the summary-only handler preserves its domain contract over a traced serving exchange. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { createRootContext } from "@idhazh/common-contracts/create-operation-context";
import { readCloudEvent } from "@idhazh/common-contracts/read-cloud-event";
import { readTraceContext, writeTraceContext } from "@idhazh/common-contracts/propagate-trace-context";
import { GenerateModelCompletionResponseSchema, servingPath } from "@idhazh/llama-serving/contracts";
import { createSummaryHandler } from "../src/api/serve-http-api.js";
import { createSummaryListener } from "../src/api/create-summary-listener.js";
import { SUMMARY_GENERATOR_EVENT_SOURCE } from "../src/declare-event-source.js";
import { GENERATE_SUMMARY_PATH, SUMMARY_GENERATOR_HEALTH_PATH } from "../src/api/api-paths.js";
import { loadGeneratorConfig } from "../src/config/load-generator-config.js";
import { SummaryResultSchema } from "../src/schemas/summary-result.schema.js";
import { SUMMARY_RESPONSE_FORMAT } from "../src/schemas/declare-summary-response-format.js";
import { buildModelRequest } from "../src/services/model-request.service.js";
import {
  readJson, readRecordedBinding, readRecordedRuntime, replayServingReply, withConfig, type RecordedNativeReply,
} from "./model-recordings.js";

const recorded = readJson<RecordedNativeReply>("tests/fixtures/typescript-metadata/summarizer-model-response.json");
const binding = await readRecordedBinding();
const runtime = await readRecordedRuntime();
const json = (value: unknown = recorded, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
const connectModel = replayServingReply(binding, async () => json());
const request = (body: unknown, headers: Record<string, string> = {}, signal?: AbortSignal) =>
  new Request(`http://localhost${GENERATE_SUMMARY_PATH}`, {
    method: "POST", headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body), signal,
  });
const digest = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");

test("concurrent default and override requests produce only summaries and never publish private reports", () =>
  withConfig(async root => {
    const selected = loadGeneratorConfig(root);
    const calls: { data: unknown; context?: ReturnType<typeof readTraceContext> }[] = [], events: unknown[] = [];
    const report = path.join(root, "step-summary.md");
    writeFileSync(report, "Existing report.");
    const previous = process.env.GITHUB_STEP_SUMMARY;
    process.env.GITHUB_STEP_SUMMARY = report;
    const handler = createSummaryHandler({
      ...selected, runtime, writeEvent: event => { events.push(event); },
      connectModel: replayServingReply(binding, async serving => {
        assert.equal(new URL(serving.url).pathname, servingPath("complete"));
        calls.push({
          data: await serving.json(),
          context: readTraceContext(Object.fromEntries(serving.headers)),
        });
        return json();
      }),
    });
    try {
      const incoming = createRootContext({ traceState: "test=recorded" });
      const texts = [{ input_text: " First source. " }, {
        input_text: "Second source.", system_prompt: " Exact replacement prompt. ",
      }];
      const responses = await Promise.all(texts.map(text => handler(request(text, writeTraceContext(incoming)))));
      assert.deepEqual(responses.map(response => response.status), [200, 200]);
      const [a, b] = await Promise.all(responses.map(async response => SummaryResultSchema.parse(await response.json())));
      assert.deepEqual(Object.keys(a.data), ["headline", "executive_summary", "key_points"]);
      assert.deepEqual(a.usage, { prompt_tokens: 703, completion_tokens: 340 });
      assert.equal(a.prompt_source, "default");
      assert.equal(a.prompt_sha256, digest(selected.systemPrompt));
      assert.equal(b.prompt_source, "override");
      assert.equal(b.prompt_sha256, digest(texts[1].system_prompt!));
      for (const [index, response] of responses.entries()) {
        const api = readTraceContext(Object.fromEntries(response.headers));
        const payload = buildModelRequest(runtime, texts[index].system_prompt ?? selected.systemPrompt,
          texts[index].input_text, SUMMARY_RESPONSE_FORMAT);
        const serving = calls.find(call => JSON.stringify(call.data) === JSON.stringify(payload));
        assert.ok(serving?.context);
        assert.equal(serving.context.traceId, incoming.traceId);
        assert.notEqual(serving.context.spanId, api?.spanId);
        assert.equal(api?.traceId, incoming.traceId);
      }
      assert.notEqual(responses[0].headers.get("traceparent"), responses[1].headers.get("traceparent"));
      assert.equal(readFileSync(report, "utf8"), "Existing report.");
      assert.equal(existsSync(path.join(root, "pipeline-events.jsonl")), false);
      assert.ok(events.every(event => !JSON.stringify(event).includes("source.")));
    } finally {
      if (previous === undefined) delete process.env.GITHUB_STEP_SUMMARY;
      else process.env.GITHUB_STEP_SUMMARY = previous;
    }
  }));

test("a changed default and long text reach the typed call without a hidden rewrite", () =>
  withConfig(async root => {
    const config = loadGeneratorConfig(root).config;
    const prompt = "Changed configured default.";
    writeFileSync(path.join(root, config.prompt_file), prompt);
    const input = Array.from({ length: readJson<{ max_input_words: number }>("config/summary-generator/workflow.json").max_input_words + 1 },
      () => "word").join(" ");
    let sent: unknown;
    const response = await createSummaryHandler({
      ...loadGeneratorConfig(root), runtime, writeEvent: () => {},
      connectModel: replayServingReply(binding, async serving => { sent = await serving.json(); return json(); }),
    })(request({ input_text: input }));
    assert.equal(response.status, 200);
    assert.equal(SummaryResultSchema.parse(await response.json()).prompt_sha256, digest(prompt));
    assert.deepEqual(sent, buildModelRequest(runtime, prompt, input, SUMMARY_RESPONSE_FORMAT));
  }));

test("removed fields, blank inputs and retired routes are refused without calling serving", () =>
  withConfig(async root => {
    let calls = 0;
    const handler = createSummaryHandler({
      ...loadGeneratorConfig(root), runtime, writeEvent: () => {},
      connectModel: replayServingReply(binding, async () => { calls++; return json(); }),
    });
    for (const body of [
      {}, { input_text: " " }, { input_text: "text", system_prompt: " " },
      ...["url", "server_url", "model_name", "conversation", "session"].map(field => ({ input_text: "text", [field]: "removed" })),
    ]) {
      const response = await handler(request(body));
      assert.equal(response.status, 400);
      assert.equal((await response.json() as { code: string }).code, "INVALID_REQUEST");
    }
    for (const old of ["/health", "/api/diagnostics", "/api/summarize", `${GENERATE_SUMMARY_PATH}/`]) {
      assert.equal((await handler(new Request(`http://localhost${old}`))).status, 404);
    }
    const health = await handler(new Request(`http://localhost${SUMMARY_GENERATOR_HEALTH_PATH}`));
    assert.equal(health.status, 200);
    const wrongMethod = await handler(new Request(`http://localhost${GENERATE_SUMMARY_PATH}`));
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.get("allow"), "POST");
    assert.equal(calls, 0);
  }));

test("the summary body and served request each retain their configured exact byte limit", () =>
  withConfig(async root => {
    const selected = loadGeneratorConfig(root);
    const body = { input_text: "UTF-8 \u00e9 text." };
    const inputBytes = Buffer.byteLength(JSON.stringify(body));
    const modelBytes = Buffer.byteLength(JSON.stringify(
      buildModelRequest(runtime, selected.systemPrompt, body.input_text, SUMMARY_RESPONSE_FORMAT),
    ));
    for (const [inputLimit, modelLimit, expected] of [
      [inputBytes, modelBytes, 200], [inputBytes - 1, modelBytes, 413], [inputBytes, modelBytes - 1, 413],
    ]) {
      const handler = createSummaryHandler({
        ...selected, runtime, connectModel, writeEvent: () => {},
        config: { ...selected.config, max_request_bytes: inputLimit, max_native_request_bytes: modelLimit },
      });
      const response = await handler(request(body));
      assert.equal(response.status, expected);
      if (expected === 413) assert.equal((await response.json() as { code: string }).code, "REQUEST_TOO_LARGE");
    }
  }));

test("malformed or incomplete served answers cannot become summaries or appear in diagnostics", () =>
  withConfig(async root => {
    const selected = loadGeneratorConfig(root);
    for (const fault of ["summary", "json", "incomplete", "count", "choices"]) {
      const reply = structuredClone(recorded);
      if (fault === "summary") reply.choices[0].message.content = '{"headline":"Only a title"}';
      if (fault === "json") reply.choices[0].message.content = "private invalid model reply";
      if (fault === "incomplete") reply.choices[0].finish_reason = "length";
      if (fault === "count") reply.usage.completion_tokens = -1;
      if (fault === "choices") reply.choices = [];
      const events: unknown[] = [];
      const response = await createSummaryHandler({
        ...selected, runtime, writeEvent: event => events.push(event),
        connectModel: replayServingReply(binding, async () => json(reply)),
      })(request({ input_text: "Private source." }));
      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), { error: "The summary could not be generated.", code: "GENERATE_SUMMARY_FAILED" });
      const event = readCloudEvent(events[0], value => value);
      assert.equal(event.source, SUMMARY_GENERATOR_EVENT_SOURCE);
      assert.equal(event.traceparent, response.headers.get("traceparent"));
      assert.doesNotMatch(JSON.stringify(event), /Private source|private invalid model reply|server_pid|start_ticks/);
    }
  }));

test("typed response size, usage fallback, and longer model time remain independent of domain body admission", () =>
  withConfig(async root => {
    const selected = loadGeneratorConfig(root);
    const reply = { ...recorded, usage: null, timings: { prompt_n: 7, predicted_n: 0 } };
    const bytes = Buffer.byteLength(JSON.stringify(GenerateModelCompletionResponseSchema.parse(reply)));
    for (const [limit, status] of [[bytes, 200], [bytes - 1, 500]]) {
      const result = await createSummaryHandler({
        ...selected, runtime, writeEvent: () => {},
        config: { ...selected.config, max_native_response_bytes: limit },
        connectModel: replayServingReply(binding, async () => json(reply)),
      })(request({ input_text: "text" }));
      assert.equal(result.status, status);
      if (status === 200) assert.deepEqual(SummaryResultSchema.parse(await result.json()).usage,
        { prompt_tokens: 7, completion_tokens: 0 });
    }
    let aborted = false;
    const events: unknown[] = [];
    const timed = await createSummaryHandler({
      ...selected, runtime, writeEvent: event => events.push(event),
      connectModel: replayServingReply({ ...binding, timeout_ms: 10 }, async serving => {
        return new Promise<Response>((_, reject) => serving.signal.addEventListener("abort", () => {
          aborted = true;
          reject(serving.signal.reason);
        }, { once: true }));
      }),
    })(request({ input_text: "Await the model within its own deadline." }));
    assert.equal(timed.status, 500);
    assert.equal(aborted, true);
    assert.match(JSON.stringify(events), /"kind":"timeout"/);
  }));

test("the listener disables idle cutoff but bounds domain body reads before dispatch", () =>
  withConfig(async root => {
    const selected = loadGeneratorConfig(root);
    const config = { ...selected.config, hostname: "::1" as const, body_read_timeout_ms: 10 };
    let calls = 0;
    const listener = createSummaryListener({
      ...selected, config, runtime, writeEvent: () => {},
      connectModel: replayServingReply(binding, async () => { calls++; return json(); }),
    });
    assert.equal(listener.hostname, config.hostname);
    assert.equal(listener.port, config.port);
    assert.equal(listener.idleTimeout, 0);
    for (const [headers, expected] of [[{}, 408], [{ "Content-Length": String(config.max_request_bytes + 1) }, 413]] as const) {
      let cancelled = false;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) { controller.enqueue(new TextEncoder().encode("{")); },
        cancel() { cancelled = true; },
      });
      const init: RequestInit & { duplex: "half" } = { method: "POST", body: stream, headers, duplex: "half" };
      const response = await listener.fetch(new Request(`http://localhost${GENERATE_SUMMARY_PATH}`, init));
      assert.equal(response.status, expected);
      assert.equal(cancelled, true);
    }
    assert.equal(calls, 0);
  }));

test("caller cancellation reaches the already-dispatched serving request", async () => {
  const started = Promise.withResolvers<AbortSignal>();
  const cancellation = new AbortController();
  const pending = createSummaryHandler({
    ...loadGeneratorConfig(), runtime, writeEvent: () => {},
    connectModel: replayServingReply(binding, async serving => {
      started.resolve(serving.signal);
      return new Promise<Response>((_, reject) =>
        serving.signal.addEventListener("abort", () => reject(serving.signal.reason), { once: true }));
    }),
  })(request({ input_text: "Cancelled after dispatch." }, {}, cancellation.signal));
  const servingSignal = await started.promise;
  cancellation.abort();
  assert.equal((await pending).status, 500);
  assert.equal(servingSignal.aborted, true);
});
