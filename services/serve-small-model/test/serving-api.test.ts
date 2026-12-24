import { describe, expect, test } from "bun:test";
import { GenerateModelCompletionResponseSchema, ServingFailureSchema } from "../../llama-serving/src/declare-serving-api";
import { createServingApp } from "../src/create-serving-app";
import { ROUTES } from "../src/declare-serving-contracts";
import type { CompletionRequest } from "../src/declare-serving-contracts";
import { readEngineStream } from "../src/read-engine-stream";
import { CUT_REPLY, replay } from "./recorded-engine-replies";

const host = "127.0.0.1:8805";
const request = { model: "gemma-4-e2b-it", max_tokens: 16, messages: [{ role: "user", content: "Count to fifty." }] };

function serve(events: string[] = []) {
  return createServingApp({
    host, maxRequestBytes: 4_096, requestTimeoutMs: 5_000,
    readiness: {
      model_id: "gemma-4-e2b-it", runtime: "litert-lm", runtime_version: "0.21.0", weights_sha256: "a".repeat(64),
      weights_bytes: 1, context_tokens: 8_192, cpu_threads: 4, load_ms: 1,
    },
    async complete({ messages }: CompletionRequest) {
      events.push(`start ${messages[0]!.content}`);
      const { body, now } = replay(CUT_REPLY);
      const reply = await readEngineStream(body, { model: "gemma-4-e2b-it", maxTokens: 16, maxReplyBytes: 1 << 20, started: 0, now });
      events.push(`end ${messages[0]!.content}`);
      return reply;
    },
  });
}

const post = (app: ReturnType<typeof serve>, body: unknown, headers: Record<string, string> = {}) => app.fetch(
  new Request(`http://${host}${ROUTES.complete}`, { method: "POST", headers: { host, ...headers }, body: JSON.stringify(body) }),
);

describe("small-model API", () => {
  test("a reply and a refusal both read as llama-serving replies", async () => {
    const app = serve();
    const completed = await post(app, request, { traceparent: "00-0123456789abcdef0123456789abcdef-0123456789abcdef-00" });
    expect(completed.status).toBe(200);
    expect(completed.headers.get("traceparent")).toStartWith("00-0123456789abcdef0123456789abcdef-");
    expect(GenerateModelCompletionResponseSchema.parse(await completed.json()).choices[0]!.finish_reason).toBe("length");

    const refused = await post(app, { ...request, min_p: 0.05 });
    expect(refused.status).toBe(400);
    expect(ServingFailureSchema.parse(await refused.json()).code).toBe("INVALID_REQUEST");
    expect((await post(app, { ...request, temperature: 0.8 })).status).toBe(400);
  });

  test("another model, a browser origin and an oversized body are refused", async () => {
    const app = serve();
    expect((await post(app, { ...request, model: "qwen3-5-2b-int8" })).status).toBe(400);
    expect((await post(app, request, { origin: "https://example.com" })).status).toBe(403);
    expect((await post(app, { ...request, messages: [{ role: "user", content: "x".repeat(5_000) }] })).status).toBe(413);
  });

  test("the engine is asked one request at a time", async () => {
    const events: string[] = [];
    const app = serve(events);
    const message = (content: string) => ({ ...request, messages: [{ role: "user", content }] });
    await Promise.all([post(app, message("first")), post(app, message("second"))]);
    expect(events).toEqual(["start first", "end first", "start second", "end second"]);
  });
});
