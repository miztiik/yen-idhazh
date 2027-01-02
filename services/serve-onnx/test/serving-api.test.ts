import { describe, expect, test } from "bun:test";
import { GenerateModelCompletionResponseSchema, ServingFailureSchema } from "../../llama-serving/src/declare-serving-api";
import { createServingApp } from "../src/create-serving-app";
import { ONNX_LEASE_HEADER, ROUTES } from "../src/declare-serving-contracts";
import { readCompletion } from "../src/own-engine";
import { GENERATED } from "./recorded-engine-answers";

const host = "127.0.0.1:8806";
const lease = "b".repeat(64);
const model = "qwen3-8-2b-server";
const request = { model, max_tokens: 64, messages: [{ role: "user", content: "What is 2 plus 2?" }] };

function serve(reasons = true) {
  return createServingApp({
    host, lease, reasons, maxRequestBytes: 4_096, requestTimeoutMs: 5_000,
    readiness: {
      model_id: model, runtime: "transformers-js",
      runtime_versions: { transformers_js: "4.4.0", onnxruntime_node: "1.31.1" }, repo: "org/model",
      revision: "0".repeat(40), files: [{ path: "onnx/model_q4.onnx_data", bytes: 1, sha256: "a".repeat(64) }],
      context_tokens: 8_192, cpu_threads: 2, load_ms: 1,
    },
    engine: {
      complete: async () => readCompletion(GENERATED, { model, maxReplyBytes: 1 << 20 }),
      render: async () => ({ prompt: "rendered" }),
      tokenize: async () => ({ tokens: [1, 2] }),
    },
  });
}

const post = (app: ReturnType<typeof serve>, route: string, body: unknown, headers: Record<string, string> = {}) =>
  app.fetch(new Request(`http://${host}${route}`, {
    method: "POST", headers: { host, [ONNX_LEASE_HEADER]: lease, ...headers }, body: JSON.stringify(body),
  }));

describe("ONNX API", () => {
  test("completions read as llama-serving replies with their reasoning apart, beside render and tokenize", async () => {
    const app = serve();
    const completed = await post(app, ROUTES.complete, request);
    expect(completed.status).toBe(200);
    expect(GenerateModelCompletionResponseSchema.parse(await completed.json()).choices[0]!.message.reasoning_content)
      .toBe("2 plus 2.");
    expect(await (await post(app, ROUTES.render, { messages: request.messages })).json()).toEqual({ prompt: "rendered" });
    expect(await (await post(app, ROUTES.tokenize, { content: "hi", parse_special: true })).json()).toEqual({ tokens: [1, 2] });
  });

  test("a missing token, an unhonoured control, another model and thinking it cannot do are refused", async () => {
    const app = serve();
    const refused = await post(app, ROUTES.complete, request, { [ONNX_LEASE_HEADER]: "c".repeat(64) });
    expect(refused.status).toBe(403);
    expect(ServingFailureSchema.parse(await refused.json()).code).toBe("NOT_OWNED");
    expect((await post(app, ROUTES.complete, { ...request, top_k: 40 })).status).toBe(400);
    expect((await post(app, ROUTES.complete, { ...request, min_p: 0.05 })).status).toBe(400);
    expect((await post(app, ROUTES.complete, { ...request, model: "gemma-4-e2b-server" })).status).toBe(400);
    const thinking = { ...request, chat_template_kwargs: { enable_thinking: true } };
    expect((await post(serve(false), ROUTES.complete, thinking)).status).toBe(400);
  });
});
