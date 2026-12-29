/** Exercise the real dated API and native adapter with in-memory HTTP exchanges. */
import { expect, spyOn, test } from "bun:test";
import { createRootContext } from "@idhazh/common-contracts";
import { LLAMA_SERVING_CONTRACT_VERSION } from "@idhazh/common-contracts/schemas/llama-serving";
import { createBoundServingClient, readServingBinding, SERVING_BINDING_ENV, type ServingBinding } from "../src/bind-serving-client";
import { createServingApp } from "../src/create-serving-app";
import { createServingClient } from "../src/create-serving-client";
import { SERVING_API_VERSION, SERVING_LEASE_HEADER, servingPath } from "../src/declare-serving-api";
import type { GenerateModelCompletionRequest } from "../src/declare-serving-api";
import { readProbabilityWindow } from "../src/measure-probability-mode";
import { createNativeServingTransport } from "../src/native-transport";
import type { ServingHttpSend, ServingLimits } from "../src/native-transport";

const origin = "http://127.0.0.1:3011";
const nativeOrigin = "http://127.0.0.1:8080";
const lease = "a".repeat(64);
const readiness = {
  model_id: "local-example",
  preset_sha256: "b".repeat(64),
  weights_sha256: "c".repeat(64),
  runtime_build: "b12359",
  context_tokens: 8192,
  slots: 1,
  chat_template: null,
};
const limits = { max_request_bytes: 4096, max_response_bytes: 65536, body_read_timeout_ms: 1000 };
const messages = [{ role: "user" as const, content: "Article text." }];
const chat = {
  messages, model: readiness.model_id, stream: false, temperature: 0, max_tokens: 32,
  chat_template_kwargs: { enable_thinking: true }, cache_prompt: false,
  reasoning_budget_tokens: 8, reasoning_budget_message: "",
  response_format: { type: "json_schema", json_schema: {
    name: "answer", strict: true, schema: { $ref: "#/$defs/answer", $defs: { answer: { type: "object" } } },
  } },
  logprobs: true, top_logprobs: 2, post_sampling_probs: false,
} satisfies GenerateModelCompletionRequest;
const message = { content: "Answer.", reasoning_content: null };
const nativeChoice = { message, index: 0, finish_reason: "stop" };

function fixture(send: ServingHttpSend, options?: {
  limits?: ServingLimits; assertOwned?: () => void; progressIntervalMs?: number;
}) {
  const context = createRootContext();
  const lifetime = new AbortController();
  const bounds = options?.limits ?? limits;
  const signal = lifetime.signal;
  const transport = createNativeServingTransport({
    origin: nativeOrigin, assertOwned: options?.assertOwned ?? (() => {}), timeoutMs: 2000, signal, limits: bounds,
  }, send);
  const app = createServingApp({
    host: new URL(origin).host, lease, context, signal, readiness, limits: bounds, transport,
    progressIntervalMs: options?.progressIntervalMs,
  });
  const client = createServingClient({ origin, lease, timeoutMs: 2000, limits: bounds, context, signal },
    async (url, { method, headers, body, signal }) => {
      const init = { method, body: body ?? null, headers: new Headers(headers), signal };
      if (body !== undefined) init.headers.set("Content-Type", "application/json");
      return app.fetch(new Request(url, init));
    });
  const post = (body: unknown, headers: Record<string, string> = {}, query = "") =>
    app.fetch(new Request(`${origin}${servingPath("complete")}${query}`, {
      method: "POST",
      headers: { Host: new URL(origin).host, "Content-Type": "application/json", [SERVING_LEASE_HEADER]: lease, ...headers },
      body: JSON.stringify(body),
    }));
  return { app, client, lifetime, post };
}

test("the private subprocess binding cannot choose a serving destination", () => {
  const binding = {
    version: SERVING_API_VERSION, lease, context: createRootContext(), limits, timeout_ms: 2000,
    model_process: { pid: 123, start_ticks: "456" },
    llama_cpp_release: { build: readiness.runtime_build, asset: `llama-${readiness.runtime_build}-bin-ubuntu-x64.tar.gz`, sha256: "d".repeat(64) },
    model_observation: {
      version: LLAMA_SERVING_CONTRACT_VERSION, models_file: "models/example.json",
      model_id: readiness.model_id, preset_sha256: readiness.preset_sha256,
      files: [{
        repo: "fixture/model", file: "example.gguf", revision: "a".repeat(40),
        content_id: { kind: "sha256", digest: readiness.weights_sha256 }, byte_count: 7,
      }],
    },
  } satisfies ServingBinding;
  expect(readServingBinding({ [SERVING_BINDING_ENV]: JSON.stringify(binding) })).toEqual(binding);
  expect(() => createBoundServingClient({
    root: ".", env: { [SERVING_BINDING_ENV]: JSON.stringify({ ...binding, origin: "http://127.0.0.1:8081" }) },
  })).toThrow(/^The private job-local serving binding is invalid$/u);
});

test("the leased client preserves native controls and validated evidence, including non-UTF-8 token pieces", async () => {
  const exchanges = [
    { path: "/apply-template", request: { messages, add_generation_prompt: false },
      reply: { prompt: "Rendered text.", native_extra: "omit" } },
    { path: "/tokenize", request: { content: "Rendered text.", add_special: true, parse_special: false },
      reply: { tokens: [0, 7] } },
    { path: "/tokenize", request: { content: "Rendered text.", with_pieces: true },
      reply: { tokens: [{ id: 0, piece: "text" }, { id: 7, piece: [194] }] } },
    { path: "/v1/chat/completions", request: chat, reply: {
      model: readiness.model_id,
      choices: [{ ...nativeChoice, logprobs: { content: [{ token: "Answer", logprob: -0.5,
        top_logprobs: [{ token: "Reply", logprob: -1, bytes: [82], native_extra: 9 }],
      }] } }],
      timings: { prompt_ms: 1, prompt_per_second: 2, cache_n: 0, native_extra: 9 },
      id_slot: 0, tokens_cached: 0, native_extra: 9,
    } },
    { path: "/slots", request: undefined, reply: [
      { is_processing: true, id_task: 7, n_prompt_tokens_processed: 12, next_token: [{ n_decoded: 4 }], prompt: "omit" },
    ] },
  ];
  const { app, client } = fixture(async (target, init) => {
    const exchange = exchanges.shift()!;
    expect(target.origin).toBe(nativeOrigin);
    expect(target.pathname).toBe(exchange.path);
    expect(init.method).toBe(exchange.request === undefined ? "GET" : "POST");
    expect(init.headers).toBeUndefined();
    expect(init.body).toBe(exchange.request === undefined ? undefined : JSON.stringify(exchange.request));
    return Response.json(exchange.reply);
  });
  expect(await client.readiness()).toEqual(readiness);
  const schema = await app.fetch(new Request(`${origin}/api/2026-12-23/get-llama-serving-schema`, {
    headers: { Host: new URL(origin).host, [SERVING_LEASE_HEADER]: lease },
  }));
  expect(await schema.json()).toMatchObject({
    openapi: "3.1.0", paths: {
      [servingPath("complete")]: { post: { requestBody: { required: true } } },
      [servingPath("stream")]: { post: { responses: { 200: { content: { "text/event-stream": {} } } } } },
    },
  });
  expect(await client.render({ messages, add_generation_prompt: false })).toEqual({ prompt: "Rendered text." });
  expect(await client.tokenize({ content: "Rendered text.", add_special: true, parse_special: false })).toEqual({ tokens: [0, 7] });
  expect(await client.tokenize({ content: "Rendered text.", with_pieces: true })).toEqual({
    tokens: [{ id: 0, piece: "text" }, { id: 7, piece: [194] }],
  });
  expect(await client.complete(chat)).toEqual({
    model: readiness.model_id,
    choices: [{ ...nativeChoice, logprobs: { content: [{ token: "Answer", logprob: -0.5,
      top_logprobs: [{ token: "Reply", logprob: -1, bytes: [82] }],
    }] } }],
    timings: { prompt_ms: 1, prompt_per_second: 2, cache_n: 0 },
    id_slot: 0, tokens_cached: 0,
  });
  expect(await client.slots()).toEqual({ state: "processing", task_id: 7, prompt_tokens_processed: 12, tokens_decoded: 4 });
  expect(exchanges).toHaveLength(0);
  await app.close();
});

test("the serving client preserves sampled probabilities without inventing logprobs", async () => {
  const request = { ...chat, post_sampling_probs: true };
  const selected = { token: "YES", prob: 0.75, bytes: [89, 69, 83] };
  const alternative = { token: "NO", prob: 0.125 };
  const probabilities = [
    { ...selected, top_probs: [selected, alternative] },
    { ...selected, top_logprobs: [selected, alternative] },
    { ...selected, top_probs: [{ ...alternative, prob: 1.125 }] },
    { ...selected, top_probs: [{ token: "NO" }] },
  ];
  const { app, client } = fixture(async (_target, init) => {
    expect(JSON.parse(init.body!)).toMatchObject({ post_sampling_probs: true });
    return Response.json({
      choices: [{ ...nativeChoice, logprobs: { content: [probabilities.shift()] } }],
    });
  });
  for (const window of ["top_probs", "top_logprobs"] as const) {
    const reply = await client.complete(request);
    expect(reply.choices[0]?.logprobs?.content?.[0]).toEqual({ ...selected, [window]: [selected, alternative] });
    expect(readProbabilityWindow(reply)).toMatchObject({
      returned: 2, mass: 0.875, selected: { ...selected, logprob: null },
      entries: [{ ...selected, logprob: null }, { ...alternative, logprob: null }],
    });
  }
  for (let i = 0; i < 2; i++) await expect(client.complete(request)).rejects.toMatchObject({ code: "BAD_REPLY" });
  await app.close();
});

test("the serving boundary preserves refusal and unsupported-call evidence, not call details", async () => {
  const { app, client } = fixture(async () => Response.json({
    error: { message: "private runtime detail" },
    choices: [{ ...nativeChoice, message: {
      ...message, refusal: "declined",
      tool_calls: [{ function: { name: "not-an-operation", arguments: "{}" } }],
      function_call: { name: "another-name" },
    } }],
  }));
  expect(await client.complete(chat)).toEqual({
    error: {},
    choices: [{ ...nativeChoice, message: { ...message, refusal: "declined", tool_calls: [{}], function_call: {} } }],
  });
  await app.close();
});

test("unowned callers and conflicting or unadmitted controls cannot send any model request", async () => {
  let sent = 0;
  const { app, post } = fixture(async () => { sent++; return new Response(); });
  for (const headers of [{ Origin: "null" }, { Host: "other.example" }, { [SERVING_LEASE_HEADER]: "wrong" }]) {
    const reply = await post(chat, headers);
    expect(reply.status).toBe(403);
    expect(await reply.json()).toEqual({ code: "NOT_OWNED", prompt_tokens: null, context_tokens: null });
  }
  for (const body of [
    { ...chat, model: "another-model" },
    { ...chat, url: "http://other.example" },
    { ...chat, response_format: { type: "json_object", schema: { properties: {
      answer: { $ref: "http://other.example/schema" },
    } } } },
    { ...chat, stream: true },
    { ...chat, grammar: "root ::= \"answer\"" },
    { ...chat, n_predict: 32 },
    { ...chat, n_probs: 2 },
  ]) {
    const reply = await post(body);
    expect(reply.status).toBe(400);
    expect(await reply.json()).toMatchObject({ code: "INVALID_REQUEST" });
  }
  expect((await post(chat, {}, "?url=http://other.example")).status).toBe(400);
  expect(sent).toBe(0);
  await app.close();
});

test("native context refusal only crosses as validated counts, with no error message or retry", async () => {
  let sent = 0;
  const { app, client, post } = fixture(async () => {
    sent++;
    return Response.json({ error: {
      type: "exceed_context_size_error", n_prompt_tokens: "8193", n_ctx: 8192, message: "private native detail",
    } }, { status: 400 });
  });
  const reply = await post(chat);
  expect(reply.status).toBe(400);
  expect(await reply.json()).toEqual({ code: "CONTEXT_EXCEEDED", prompt_tokens: null, context_tokens: 8192 });
  await expect(client.complete(chat)).rejects.toMatchObject({
    code: "CONTEXT_EXCEEDED", status: 400, prompt_tokens: null, context_tokens: 8192,
  });
  expect(sent).toBe(2);
  await app.close();
});

test("byte limits and native reply schemas reject before exposing raw data or following a redirect", async () => {
  const responses = [
    new Response("x".repeat(1025)),
    Response.json({ model: readiness.model_id, choices: [nativeChoice], usage: { prompt_tokens: "1" } }),
    Response.json({ tokens: [0] }),
    new Response(null, { status: 302, headers: { Location: "http://other.example" } }),
    new Response(null, { status: 501 }),
  ];
  const { app, client, post } = fixture(async () => responses.shift()!, {
    limits: { ...limits, max_request_bytes: 512, max_response_bytes: 1024 },
  });
  expect((await post({ ...chat, messages: [{ role: "user", content: "x".repeat(513) }] })).status).toBe(413);
  for (let i = 0; i < 2; i++) {
    await expect(client.complete(chat)).rejects.toMatchObject({ code: "BAD_REPLY" });
  }
  await expect(client.tokenize({ content: "text", with_pieces: true })).rejects.toMatchObject({ code: "BAD_REPLY" });
  await expect(client.complete(chat)).rejects.toMatchObject({ code: "BAD_REPLY" });
  expect(await client.slots()).toBeNull();
  expect(responses).toHaveLength(0);
  await app.close();
});

test("ownership must still hold after receiving a valid native response", async () => {
  let owned = true;
  let sent = 0;
  const { app, client } = fixture(async () => {
    owned = false;
    sent++;
    return Response.json({ prompt: "Text from a no-longer-owned listener." });
  }, { assertOwned: () => { if (!owned) throw new Error("Ownership lost"); } });
  await expect(client.render({ messages })).rejects.toMatchObject({ code: "NOT_READY", status: 503 });
  await expect(client.render({ messages })).rejects.toMatchObject({ code: "NOT_READY", status: 503 });
  expect(sent).toBe(1);
  await app.close();
});

test("a running completion logs the slot's counts until it settles", async () => {
  const progress: unknown[] = [];
  const seen = Promise.withResolvers<void>();
  const report = spyOn(console, "error").mockImplementation(line => {
    const event = JSON.parse(String(line));
    if (event.type !== "llama-serving.progress") return;
    progress.push(event.data);
    seen.resolve();
  });
  try {
    let slotReads = 0;
    const { app, client } = fixture(async target => {
      if (target.pathname === "/slots") {
        slotReads += 1;
        if (slotReads === 1) return new Response(null, { status: 500 });
        return Response.json([
          { is_processing: true, id_task: 1, n_prompt_tokens_processed: 2048, next_token: [{ n_decoded: 3 }] },
        ]);
      }
      await seen.promise;
      return Response.json({ choices: [nativeChoice] });
    }, { progressIntervalMs: 5 });
    await expect(client.complete(chat)).resolves.toMatchObject({ choices: [{ message }] });
    expect(progress[0]).toMatchObject({
      operation: "generate-model-completion", prompt_tokens_processed: 2048, tokens_decoded: 3,
    });
    const readsAtCompletion = slotReads;
    await Bun.sleep(30);
    expect(slotReads).toBe(readsAtCompletion);
    await app.close();
  } finally { report.mockRestore(); }
});

const streamed = {
  messages, model: readiness.model_id, stream: true as const, stream_options: { include_usage: true }, max_tokens: 32,
};
const chunk = (delta: object, finish_reason: string | null = null) => ({
  choices: [{ index: 0, finish_reason, delta }], model: readiness.model_id, id: "native-id",
});

// Native events cut at byte boundaries that split lines and JSON, as a socket may.
function events(list: readonly (object | string)[], open = false) {
  const bytes = new TextEncoder().encode(list.map(event =>
    typeof event === "string" ? event : `data: ${JSON.stringify(event)}\n\n`).join(""));
  const cancelled = Promise.withResolvers<void>();
  let at = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at < bytes.length) controller.enqueue(bytes.slice(at, at += 11));
      else if (!open) controller.close();
    },
    cancel() { cancelled.resolve(); },
  });
  return { response: new Response(body, { headers: { "Content-Type": "text/event-stream" } }), cancelled: cancelled.promise };
}

test("a streamed completion hands on each piece of text and adds up to the whole reply", async () => {
  const { app, client, post } = fixture(async (target, init) => {
    expect(target.pathname).toBe("/v1/chat/completions");
    expect(JSON.parse(init.body!)).toEqual(streamed);
    return events([
      chunk({ role: "assistant", content: null }), ":\n\n",
      chunk({ reasoning_content: "Same " }), chunk({ reasoning_content: "day." }),
      chunk({ content: "{\"verdict\":" }), chunk({ content: "\"YES\"}" }), chunk({}, "stop"),
      { choices: [], usage: { prompt_tokens: 9, completion_tokens: 4, extra: 1 }, timings: { predicted_ms: 2 } },
      "data: [DONE]\n\n",
    ]).response;
  });
  const deltas: unknown[] = [];
  expect(await client.stream(streamed, delta => deltas.push(delta))).toEqual({
    model: readiness.model_id,
    choices: [{ index: 0, finish_reason: "stop", message: {
      role: "assistant", content: "{\"verdict\":\"YES\"}", reasoning_content: "Same day.",
    } }],
    usage: { prompt_tokens: 9, completion_tokens: 4 }, timings: { predicted_ms: 2 },
  });
  expect(deltas).toEqual([
    { reasoning_content: "Same " }, { reasoning_content: "day." }, { content: "{\"verdict\":" }, { content: "\"YES\"}" },
  ]);
  for (const body of [{ ...streamed, stream: false }, { ...streamed, logprobs: true }, { ...streamed, n: 2 }]) {
    const reply = await app.fetch(new Request(`${origin}${servingPath("stream")}`, {
      method: "POST", body: JSON.stringify(body),
      headers: { Host: new URL(origin).host, "Content-Type": "application/json", [SERVING_LEASE_HEADER]: lease },
    }));
    expect(reply.status).toBe(400);
  }
  expect((await post(streamed)).status).toBe(400);
  await app.close();
});

test("a failed stream rejects with its safe class after the text that did arrive", async () => {
  const cases = [
    { events: [chunk({ content: "partial" }), { error: { code: 500, type: "server_error", message: "private" } }],
      code: "MODEL_UNREACHABLE", text: "partial" },
    { events: [chunk({ content: "partial" })], code: "BAD_REPLY", text: "partial" },
    { events: [{ error: { code: 400, type: "exceed_context_size_error", n_ctx: 8192 } }],
      code: "CONTEXT_EXCEEDED", text: "" },
  ];
  for (const failing of cases) {
    const { app, client } = fixture(async () => events(failing.events).response);
    let text = "";
    const error = await client.stream(streamed, delta => { text += delta.content ?? ""; }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: failing.code });
    expect(JSON.stringify(error)).not.toContain("private");
    expect(text).toBe(failing.text);
    await app.close();
  }
});

test("aborting a stream part way cancels the native reply and keeps the text already handed on", async () => {
  const native = events([chunk({ reasoning_content: "Thinking" })], true);
  const { app, client } = fixture(async () => native.response);
  const stop = new AbortController();
  let thought = "";
  const reply = client.stream(streamed, delta => {
    thought += delta.reasoning_content ?? "";
    stop.abort(new Error("Deadline"));
  }, stop.signal);
  await expect(reply).rejects.toThrow("Deadline");
  await native.cancelled;
  expect(thought).toBe("Thinking");
  await app.close();
});

test("a stalled native reply is cancelled by its body deadline or by application close", async () => {
  for (const close of [false, true]) {
    const sent = Promise.withResolvers<void>();
    const cancelled = Promise.withResolvers<void>();
    const { app, client } = fixture(async () => {
      sent.resolve();
      return new Response(new ReadableStream({ cancel: () => { cancelled.resolve(); } }));
    }, { limits: { ...limits, body_read_timeout_ms: close ? 1000 : 20 } });
    const reply = client.render({ messages }).catch((error: unknown) => error);
    await sent.promise;
    if (close) await app.close();
    expect(await reply).toMatchObject({ code: close ? "NOT_READY" : "MODEL_TIMED_OUT" });
    await cancelled.promise;
    await app.close();
  }
});
