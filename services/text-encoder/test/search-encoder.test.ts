import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRootContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import { createApiApp } from "@idhazh/serve-pipeline-apis/app";
import { ApiReadySchema } from "@idhazh/serve-pipeline-apis/startup";
import type { z } from "zod";
import { createSearchApp } from "../src/create-search-app";
import type { EncoderErrorCode } from "../src/declare-encoder-contracts";
import {
  SEARCH_ENCODE_PATH, SEARCH_GROUP, SEARCH_HEALTH_PATH, SEARCH_LEASE_HEADER, SEARCH_SCHEMA_PATH, SEARCH_DIMENSIONS,
  SearchBindingSchema, SearchHealthSchema, SearchRefusalSchema, SearchTextsResultSchema,
} from "../src/declare-search-contracts";
import type { SearchSettings } from "../src/declare-search-contracts";
import { loadSearchConfig } from "../src/load-search-config";
import type { SearchConfig } from "../src/load-search-config";
import { loadSearchModel, searchSessionOptions } from "../src/load-search-model";
import type { SearchModel } from "../src/load-search-model";
import { createSearchQueue } from "../src/queue-search-requests";
import type { SearchQueue } from "../src/queue-search-requests";
import { SearchAssetError, verifySearchAssets } from "../src/verify-search-assets";
import { requestSearchVectors } from "../src/request-search-vectors";
import { startSearchTestServer } from "./start-search-test-server";

// Each model-backed case is one real forward pass of the committed int8 graph on one thread.
setDefaultTimeout(120_000);

const root = fileURLToPath(new URL("../../../", import.meta.url));
const lease = "ab".repeat(32);
const host = "127.0.0.1:8798";
// The committed vocabulary's [CLS] and [SEP] ids.
const CLS = 101;
const SEP = 102;
// The cap the pipeline reads items to: the committed knob, not a literal.
const CAP: number = (await Bun.file(join(root, "config/idhazh.json")).json() as { assist: { max_tokens: number } })
  .assist.max_tokens;

const CORPUS = [
  "India added 15,400 megawatts of solar capacity, its biggest year yet.",
  "The central bank held interest rates steady for a fourth meeting.",
  "A new open-weights language model was released under a permissive licence.",
];
// Fifteen sentences of deliberately mixed length: a crowd of sixteen is the worst case for anything that reads a
// scale off the whole tensor.
const NEIGHBOURS = Array.from({ length: 15 }, (_, index) =>
  `${Array(3 + 9 * index).fill("neighbour").join(" ")}. filler item ${index}.`);

type SearchResult = z.infer<typeof SearchTextsResultSchema>;
let config: SearchConfig;
let model: SearchModel;
beforeAll(async () => {
  config = await loadSearchConfig({ root });
  model = await loadSearchModel(config);
});
afterAll(async () => { await model.close(); });

function request(path: string, init: {
  method?: string; headers?: Record<string, string>; body?: unknown; lease?: string | null } = {}) {
  const headers: Record<string, string> = { host, "Content-Type": "application/json", ...init.headers };
  const supplied = init.lease === undefined ? lease : init.lease;
  if (supplied !== null) headers[SEARCH_LEASE_HEADER] = supplied;
  const body = init.body === undefined ? undefined : typeof init.body === "string" ? init.body : JSON.stringify(init.body);
  return new Request(`http://${host}${path}`, { method: init.method ?? "POST", headers, ...(body === undefined ? {} : { body }) });
}

function makeApp(over: { settings?: Partial<SearchSettings>; model?: SearchModel; queue?: SearchQueue } = {}) {
  return createSearchApp({
    settings: { ...config.settings, ...over.settings }, model: over.model ?? model, lease, host,
    context: createRootContext(), ...(over.queue === undefined ? {} : { queue: over.queue }),
  });
}

type App = ReturnType<typeof makeApp>;
const encode = (app: App, texts: string[], maxTokens = CAP, bindings?: Parameters<App["fetch"]>[1]) =>
  app.fetch(request(SEARCH_ENCODE_PATH, { body: { texts, max_tokens: maxTokens } }), bindings);

async function read(response: Response | Promise<Response>): Promise<SearchResult> {
  const settled = await response;
  expect(settled.status).toBe(200);
  expect(settled.headers.get("cache-control")).toBe("no-store");
  return SearchTextsResultSchema.parse(await settled.json());
}

function vectorAt(result: SearchResult, index: number): number[] {
  const entry = result.results[index];
  if (entry?.status !== "encoded") throw new Error(`Text ${index} was not encoded`);
  return entry.vector;
}

async function refusedWith(response: Response | Promise<Response>, status: number) {
  const settled = await response;
  expect(settled.status).toBe(status);
  expect(settled.headers.get("cache-control")).toBe("no-store");
  return SearchRefusalSchema.parse(await settled.json()).code;
}

async function until(condition: () => boolean, what: string) {
  const deadline = performance.now() + 15_000;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await Bun.sleep(1);
  }
}

// An answer that must arrive without anything else happening: a request that is quietly held instead fails here, not at the test timeout.
async function promptly<T>(pending: T | Promise<T>, what: string): Promise<T> {
  const timeout = Symbol("timeout");
  const outcome = await Promise.race([pending, Bun.sleep(10_000).then(() => timeout)]);
  if (outcome === timeout) throw new Error(`${what} was not answered within 10 s`);
  return outcome as T;
}

// The real model, with each forward pass held at a gate: the arithmetic is untouched, only the moment it runs moves.
function gated(real: SearchModel, gate: Promise<void>, log: string[]): SearchModel {
  return {
    ...real,
    tokenize(text, maxTokens) {
      const prepared = real.tokenize(text, maxTokens);
      return {
        ids: prepared.ids,
        async forward() {
          log.push(`start:${text}`);
          await gate;
          const vector = await prepared.forward();
          log.push(`end:${text}`);
          return vector;
        },
      };
    },
  };
}

test("model oracle (a): a text encoded alone and inside two different crowds returns byte-equal vectors", async () => {
  const app = makeApp();
  const alone = vectorAt(await read(encode(app, [CORPUS[0]!])), 0);
  const crowd = await read(encode(app, [CORPUS[0]!, ...NEIGHBOURS]));
  const another = await read(encode(app, [CORPUS[0]!, ...[...CORPUS].reverse(), ...NEIGHBOURS.slice(0, 12)]));
  expect(vectorAt(crowd, 0)).toEqual(alone);
  expect(vectorAt(another, 0)).toEqual(alone);
  // The same text in the middle of a crowd is the same vector too, and the neighbours were not all one text.
  expect(vectorAt(another, 3)).toEqual(alone);
  expect(vectorAt(crowd, 1)).not.toEqual(vectorAt(crowd, 2));
});

test("model oracle (b): a text past the request's cap is truncated at the cap and still ends in the separator", async () => {
  const long = Array(5000).fill("word").join(" ");
  for (const cap of [CAP, 64, 3]) {
    const { ids } = model.tokenize(long, cap);
    expect(ids.length, `cap ${cap}`).toBe(cap);
    expect(ids[0]).toBe(CLS);
    expect(ids.at(-1), `cap ${cap}`).toBe(SEP);
  }
  // A text whose own length is the cap is neither cut nor repaired.
  const exact = Array(CAP - 2).fill("word").join(" ");
  expect(model.tokenize(exact, CAP).ids).toEqual(model.tokenize(exact, CAP + 8).ids);
  expect(model.tokenize(exact, CAP).ids).toHaveLength(CAP);

  // Read to the cap, the long text is the shorter text it was cut down to: same ids, so the same bytes.
  const app = makeApp();
  const truncated = await read(encode(app, [long], 64));
  const cut = await read(encode(app, [Array(62).fill("word").join(" ")], 64));
  expect(truncated.results[0]).toMatchObject({ status: "encoded", tokens_in: 64 });
  expect(vectorAt(truncated, 0)).toEqual(vectorAt(cut, 0));
  const floor = await read(encode(app, [long], 3));
  expect(floor.results[0]).toMatchObject({ status: "encoded", tokens_in: 3 });
});

test("model oracle (c): every vector is 384 wide and unit length", async () => {
  const mixed = [CORPUS[1]!, Array(5000).fill("word").join(" "), "Keep <|image|> as literal text \u{1f30d}."];
  const result = await read(encode(makeApp(), mixed));
  expect(result.results).toHaveLength(mixed.length);
  for (let index = 0; index < mixed.length; index++) {
    const vector = vectorAt(result, index);
    expect(vector).toHaveLength(SEARCH_DIMENSIONS);
    expect(Math.hypot(...vector)).toBeCloseTo(1, 6);
  }
  expect(result.work).toMatchObject({ successful_texts: 3, forwards: 3, skips: 0 });
});

test("model oracle (e): both punctuation boundaries keep the token ids the browser produces", () => {
  for (const text of ["a\u061db", "a\u0c84b"]) {
    expect(model.tokenize(text, CAP).ids, JSON.stringify(text)).toEqual([CLS, 1037, 100, 1038, SEP]);
  }
});

test("a short text is read with no padding and the same text encodes identically twice", async () => {
  const { ids } = model.tokenize("Solar capacity rose.", CAP);
  expect(ids).toEqual([CLS, 5943, 3977, 3123, 1012, SEP]);
  const app = makeApp();
  const first = await read(encode(app, ["Solar capacity rose."]));
  expect(first.results[0]).toMatchObject({ tokens_in: ids.length });
  expect(vectorAt(await read(encode(app, ["Solar capacity rose."])), 0)).toEqual(vectorAt(first, 0));
});

test("the owned search route and typed client link each batch to a distinct receiving span", async () => {
  const server = await startSearchTestServer(root, 1);
  const parent = createRootContext({ traceState: "test=value" });
  try {
    const response = await fetch(`http://127.0.0.1:${server.server.port}${SEARCH_ENCODE_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json", [SEARCH_LEASE_HEADER]: server.binding.lease, ...writeTraceContext(parent),
      },
      body: JSON.stringify({ texts: ["Solar capacity rose."], max_tokens: CAP }),
    });
    expect(response.status).toBe(200);
    const received = readTraceContext({
      traceparent: response.headers.get("traceparent") ?? undefined,
      tracestate: response.headers.get("tracestate") ?? undefined,
    });
    expect(received?.traceId).toBe(parent.traceId);
    expect(received?.spanId).not.toBe(parent.spanId);
    expect(received?.traceState).toBe(parent.traceState);
    SearchTextsResultSchema.parse(await response.json());

    const observed: typeof parent[] = [];
    const durations: number[] = [];
    const vectors = await requestSearchVectors({
      root: server.clientRoot, binding: server.binding, texts: CORPUS.slice(0, 2), maxTokens: CAP,
      operation: parent, signal: new AbortController().signal,
      onMatchedResponseContext: (context, durationMs) => {
        observed.push(context);
        durations.push(durationMs);
      },
    });
    expect(vectors).toHaveLength(2);
    expect(observed).toHaveLength(2);
    const sent = server.requestContexts.slice(1);
    expect(new Set(sent.map(context => context.spanId)).size).toBe(2);
    for (const [index, context] of sent.entries()) {
      expect(context.traceId).toBe(parent.traceId);
      expect(context.spanId).not.toBe(parent.spanId);
      expect(observed[index]?.traceId).toBe(context.traceId);
      expect(observed[index]?.spanId).not.toBe(context.spanId);
      expect(Number.isFinite(durations[index])).toBe(true);
      expect(durations[index]).toBeGreaterThanOrEqual(0);
    }
    await requestSearchVectors({
      root: server.clientRoot, binding: server.binding, texts: [], maxTokens: CAP,
      operation: parent, signal: new AbortController().signal,
      onMatchedResponseContext: context => observed.push(context),
    });
    expect(observed).toHaveLength(2);
  } finally {
    await server.server.stop(true);
    await server.close();
  }
});

test("the session runs on one thread in sequential order at the configured graph level", () => {
  expect(searchSessionOptions("all")).toMatchObject({
    intraOpNumThreads: 1, interOpNumThreads: 1, executionMode: "sequential", executionProviders: ["cpu"],
    graphOptimizationLevel: "all",
  });
  expect(config.settings.graph_optimization_level).toBe("all");
  expect(searchSessionOptions("basic").graphOptimizationLevel).toBe("basic");
  expect(model.identity.graph_optimization_level).toBe(config.settings.graph_optimization_level);
});

test("a cap outside what the model reads is refused before any tokenizing", () => {
  expect(() => model.tokenize("text", 2)).toThrow(RangeError);
  expect(() => model.tokenize("text", model.capacity + 1)).toThrow(RangeError);
  expect(() => model.tokenize("text", 3.5)).toThrow(RangeError);
});

test("empty and oversized texts are skipped in-band, in order, and the work reconciles", async () => {
  const app = makeApp({ settings: { max_text_chars: 40 } });
  const texts = [CORPUS[0]!.slice(0, 30), " \n\t ", "x".repeat(41), "\u{1f30d}".repeat(41), CORPUS[1]!.slice(0, 30)];
  const result = await read(encode(app, texts));
  expect(result.results.map(entry => entry.status === "skipped" ? entry.code : entry.status)).toEqual([
    "encoded", "EMPTY_TEXT", "TEXT_TOO_LARGE", "TEXT_TOO_LARGE", "encoded",
  ]);
  expect(result.work).toMatchObject({ successful_texts: 2, forwards: 2, skips: 3 });
  expect(vectorAt(result, 0)).toEqual(vectorAt(await read(encode(app, [texts[0]!])), 0));
});

test("two requests sent together are each answered with the vectors they get alone", async () => {
  const first = [CORPUS[0]!, NEIGHBOURS[3]!];
  const second = [CORPUS[2]!, NEIGHBOURS[1]!, CORPUS[1]!];
  const apart = [await read(encode(makeApp(), first)), await read(encode(makeApp(), second))];
  const app = makeApp();
  const together = await Promise.all([read(encode(app, first)), read(encode(app, second))]);
  expect(together.map(answer => answer.results)).toEqual(apart.map(answer => answer.results));
});

test("search encoder (d): one request is admitted while a second waits in order and one past max_queued_requests is refused BUSY", async () => {
  const log: string[] = [];
  let open = () => {};
  const gate = new Promise<void>(resolve => { open = resolve; });
  const queue = createSearchQueue(1);
  const app = makeApp({ model: gated(model, gate, log), queue });
  let optedOut = 0;
  const bindings = { disableIdleTimeout: () => { optedOut++; } };

  const first = encode(app, ["first text"], CAP, bindings);
  await until(() => log.length === 1, "the first request to start its forward pass");
  const second = encode(app, ["second text"], CAP, bindings);
  await until(() => queue.waiting === 1, "the second request to take its queue place");
  const third = encode(app, ["third text"], CAP, bindings);
  expect(await refusedWith(promptly(third, "the third request"), 503)).toBe("BUSY");
  expect(log).toEqual(["start:first text"]);
  // Every request that passed validation, whether or not it was admitted, left the idle cutoff behind.
  expect(optedOut).toBe(3);

  open();
  const answered = await Promise.all([read(first), read(second)]);
  // One forward pass at a time, in arrival order.
  expect(log).toEqual(["start:first text", "end:first text", "start:second text", "end:second text"]);
  const plain = makeApp();
  expect(vectorAt(answered[0], 0)).toEqual(vectorAt(await read(encode(plain, ["first text"])), 0));
  expect(vectorAt(answered[1], 0)).toEqual(vectorAt(await read(encode(plain, ["second text"])), 0));
  expect(queue.waiting).toBe(0);
});

test("max_queued_requests is how many requests may wait: zero refuses whatever arrives while one runs", async () => {
  const log: string[] = [];
  let open = () => {};
  const gate = new Promise<void>(resolve => { open = resolve; });
  const app = makeApp({ model: gated(model, gate, log), settings: { max_queued_requests: 0 } });
  const running = encode(app, ["running text"]);
  await until(() => log.length === 1, "the request to start its forward pass");
  expect(await refusedWith(promptly(encode(app, ["second text"]), "the second request"), 503)).toBe("BUSY");
  open();
  expect((await read(running)).results[0]).toMatchObject({ status: "encoded" });
});

test("the queue admits one turn, holds the rest in arrival order and drops a waiter whose caller left", async () => {
  const turnOf = (outcome: Awaited<ReturnType<SearchQueue["acquire"]>>) => {
    if (typeof outcome === "string") throw new Error(`Expected a turn, got ${outcome}`);
    return outcome;
  };
  const queue = createSearchQueue(2);
  const caller = new AbortController();
  const leaving = new AbortController();
  const order: string[] = [];
  const first = turnOf(await queue.acquire(caller.signal));
  const second = queue.acquire(caller.signal).then(turn => { order.push("second"); return turn; });
  const abandoned = queue.acquire(leaving.signal);
  expect(queue.waiting).toBe(2);
  expect(await promptly(queue.acquire(caller.signal), "a request past the bound")).toBe("BUSY");
  leaving.abort();
  expect(await abandoned).toBe("ABORTED");
  expect(queue.waiting).toBe(1);
  const third = queue.acquire(caller.signal).then(turn => { order.push("third"); return turn; });
  expect(queue.waiting).toBe(2);
  first.release();
  const next = turnOf(await second);
  expect(order).toEqual(["second"]);
  next.release();
  const last = turnOf(await third);
  expect(order).toEqual(["second", "third"]);
  last.release();
  last.release();
  expect(queue.waiting).toBe(0);
  await queue.close();
  expect(await queue.acquire(caller.signal)).toBe("BUSY");
});

test("every refusal names its code, and the host, origin and lease guards come first", async () => {
  let optedOut = 0;
  const bindings = { disableIdleTimeout: () => { optedOut++; } };
  const app = makeApp({ settings: { max_body_bytes: 2048 } });
  const body = { texts: ["text"], max_tokens: CAP };
  const cases: Array<[string, Request, number, EncoderErrorCode]> = [
    ["a wrong lease", request(SEARCH_ENCODE_PATH, { body, lease: "cd".repeat(32) }), 403, "LEASE_FORBIDDEN"],
    ["no lease", request(SEARCH_ENCODE_PATH, { body, lease: null }), 403, "LEASE_FORBIDDEN"],
    ["a foreign host", request(SEARCH_ENCODE_PATH, { body, headers: { host: "example.invalid:80" } }), 403, "HOST_FORBIDDEN"],
    ["a browser origin", request(SEARCH_ENCODE_PATH, { body, headers: { origin: "https://example.invalid" } }), 403, "ORIGIN_FORBIDDEN"],
    ["an unknown path", request("/api/2026-12-17/encode-texts", { body }), 404, "NOT_FOUND"],
    ["the text encoder's own path", request("/api/2026-12-08/encode-texts", { body }), 404, "NOT_FOUND"],
    ["a wrong method", request(SEARCH_ENCODE_PATH, { method: "GET" }), 405, "METHOD_NOT_ALLOWED"],
    ["a wrong method on health", request(SEARCH_HEALTH_PATH, { method: "POST", body }), 405, "METHOD_NOT_ALLOWED"],
    ["a body that is not JSON", request(SEARCH_ENCODE_PATH, { body: "{" }), 422, "INVALID_REQUEST"],
    ["an unknown field", request(SEARCH_ENCODE_PATH, { body: { ...body, preset: "other" } }), 422, "INVALID_REQUEST"],
    ["no cap", request(SEARCH_ENCODE_PATH, { body: { texts: ["text"] } }), 422, "INVALID_REQUEST"],
    ["a cap past the model", request(SEARCH_ENCODE_PATH, { body: { ...body, max_tokens: model.capacity + 1 } }), 422, "INVALID_REQUEST"],
    ["no texts", request(SEARCH_ENCODE_PATH, { body: { texts: [], max_tokens: CAP } }), 422, "INVALID_REQUEST"],
    ["too many texts", request(SEARCH_ENCODE_PATH, { body: { ...body, texts: Array(config.settings.max_texts + 1).fill("text") } }), 422, "INVALID_REQUEST"],
    ["another media type", request(SEARCH_ENCODE_PATH, { body: "text", headers: { "Content-Type": "text/plain" } }), 422, "UNSUPPORTED_MEDIA"],
    ["a body past its bound", request(SEARCH_ENCODE_PATH, { body: { ...body, texts: ["x".repeat(4096)] } }), 413, "BODY_TOO_LARGE"],
    // A request that fails a guard and something else after it is answered by the guard.
    ["a wrong lease on an unknown path", request("/api/2026-12-17/nope", { body, lease: "cd".repeat(32) }), 403, "LEASE_FORBIDDEN"],
    ["a wrong lease and a wrong method", request(SEARCH_ENCODE_PATH, { method: "GET", lease: "cd".repeat(32) }), 403, "LEASE_FORBIDDEN"],
    ["a wrong lease and a body that is not JSON", request(SEARCH_ENCODE_PATH, { body: "{", lease: "cd".repeat(32) }), 403, "LEASE_FORBIDDEN"],
    ["a foreign host and a wrong lease", request(SEARCH_ENCODE_PATH, { body, lease: "cd".repeat(32), headers: { host: "example.invalid:80" } }), 403, "HOST_FORBIDDEN"],
    ["a browser origin and a wrong lease", request(SEARCH_ENCODE_PATH, { body, lease: "cd".repeat(32), headers: { origin: "https://example.invalid" } }), 403, "ORIGIN_FORBIDDEN"],
  ];
  for (const [name, refused, status, code] of cases) {
    const response = app.fetch(refused, bindings);
    expect(await refusedWith(response, status), name).toBe(code);
  }
  expect(optedOut).toBe(0);
  const allowed = await app.fetch(request(SEARCH_ENCODE_PATH, { method: "GET" }));
  expect(allowed.headers.get("allow")).toBe("POST");
});

test("health reports the committed weights digest and the runtime that computed the vectors", async () => {
  const app = makeApp();
  const health = SearchHealthSchema.parse(await (await app.fetch(request(SEARCH_HEALTH_PATH, { method: "GET" }))).json());
  expect(health).toMatchObject({ status: "ready", pid: process.pid });
  const weights = join(config.model.directory, config.model.modelFile);
  expect(health.encoder.weights_sha256).toBe(createHash("sha256").update(await Bun.file(weights).bytes()).digest("hex"));
  expect(health.encoder.weights_sha256).toBe(config.model.weightsSha256);
  expect(health.encoder.runtime_versions.bun).toBe(Bun.version);
  const document = await (await app.fetch(request(SEARCH_SCHEMA_PATH, { method: "GET" }))).json() as { openapi: string };
  expect(document.openapi).toBe("3.1.0");
});

test("an encoding failure latches the process: later requests are refused and health reports failed", async () => {
  // A native session that is gone is a failure the model cannot recover from, and needs no stand-in to provoke.
  const spare = await loadSearchModel(config);
  await spare.close();
  const app = makeApp({ model: spare });
  expect(await refusedWith(encode(app, ["text"]), 500)).toBe("ENCODING_FAILED");
  expect(await refusedWith(encode(app, ["text"]), 503)).toBe("ENCODING_FAILED");
  const health = SearchHealthSchema.parse(await (await app.fetch(request(SEARCH_HEALTH_PATH, { method: "GET" }))).json());
  expect(health.status).toBe("failed");
});

test("closing the listener drains the admitted request, refuses the waiting one as BUSY and disposes the model", async () => {
  const disposable = await loadSearchModel(config);
  const log: string[] = [];
  let open = () => {};
  const gate = new Promise<void>(resolve => { open = resolve; });
  const queue = createSearchQueue(2);
  // The composition the process serves: closing it aborts every request's signal before it closes the application.
  const app = createApiApp({
    identity: ApiReadySchema.parse({
      event: "typescript_api_ready", nonce: randomUUID(), pid: process.pid, port: 8798,
      group: SEARCH_GROUP, modules: [SEARCH_GROUP], enabled: true,
    }),
    create: () => createSearchApp({
      settings: config.settings, model: gated(disposable, gate, log), lease, host, context: createRootContext(), queue,
    }),
  });
  const running = encode(app, ["running text"]);
  await until(() => log.length === 1, "the request to start its forward pass");
  const waiting = encode(app, ["waiting text"]);
  await until(() => queue.waiting === 1, "the second request to take its queue place");
  let closed = false;
  const closing = app.close().then(() => { closed = true; });
  expect(await refusedWith(promptly(waiting, "the waiting request"), 503)).toBe("BUSY");
  const late = await promptly(encode(app, ["late text"]), "the late request");
  expect(late.status).toBe(503);
  expect(await late.json()).toEqual({ code: "SERVER_CLOSING" });
  await Bun.sleep(25);
  expect(closed).toBe(false);
  open();
  expect((await read(running)).results[0]).toMatchObject({ status: "encoded" });
  await closing;
  expect(() => disposable.tokenize("after close", CAP)).toThrow();
});

test("a caller that leaves in the middle of its body is released at once", async () => {
  const leaving = new AbortController();
  const stalled = new Request(`http://${host}${SEARCH_ENCODE_PATH}`, {
    method: "POST", headers: { host, "Content-Type": "application/json", [SEARCH_LEASE_HEADER]: lease },
    // The first read of the body is the moment the caller leaves, and no byte ever follows.
    body: new ReadableStream({ pull() { leaving.abort(); return new Promise<void>(() => {}); } }),
    duplex: "half", signal: leaving.signal,
  } as RequestInit);
  expect(await refusedWith(promptly(makeApp().fetch(stalled), "the stalled request"), 422)).toBe("INVALID_REQUEST");
});

test("the asset check names a missing directory, a missing file and a changed file", async () => {
  const directory = await mkdtemp(join(tmpdir(), "search-assets-"));
  try {
    await writeFile(join(directory, "a.json"), "{}");
    const digest = createHash("sha256").update("{}").digest("hex");
    await verifySearchAssets(directory, { "a.json": digest });
    const refusal = async (path: string, digests: Record<string, string>) => {
      try { await verifySearchAssets(path, digests); } catch (error) {
        if (error instanceof SearchAssetError) return error.code;
        throw error;
      }
      return "accepted";
    };
    expect(await refusal(join(directory, "absent"), { "a.json": digest })).toBe("ASSETS_MISSING");
    expect(await refusal(directory, { "b.json": digest })).toBe("ASSETS_MISSING");
    expect(await refusal(directory, { "a.json": "0".repeat(64) })).toBe("ASSETS_INVALID");
  } finally {
    await rm(directory, { recursive: true });
  }
});

async function firstLine(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = "";
  while (!text.includes("\n")) {
    const { value, done } = await reader.read();
    if (done) throw new Error("The listener exited before it printed its binding");
    text += decoder.decode(value, { stream: true });
  }
  reader.releaseLock();
  return text.slice(0, text.indexOf("\n"));
}

test("the test listener prints a binding the contract accepts, serves the same bytes and stops when stdin closes", async () => {
  const secret = "a distinctive sentence that no log line may repeat";
  const child = Bun.spawn([process.execPath, "run", fileURLToPath(new URL("./serve-search-encoder.ts", import.meta.url))], {
    cwd: root, stdin: "pipe", stdout: "pipe", stderr: "pipe",
  });
  let binding: z.infer<typeof SearchBindingSchema> | undefined;
  try {
    const printed = JSON.parse(await firstLine(child.stdout)) as { origin: string; lease: string; binding: unknown };
    binding = SearchBindingSchema.parse(printed.binding);
    expect(Object.keys(printed).sort()).toEqual(["binding", "lease", "origin"]);
    expect(printed.lease).toBe(binding.lease);
    expect(printed.origin).toMatch(/^http:\/\/127\.0\.0\.1:[1-9]\d*$/);
    expect(binding.encoder).toEqual(model.identity);
    expect(binding.limits).toEqual({
      max_texts: config.settings.max_texts, max_tokens: model.capacity,
      request_timeout_ms: config.settings.request_timeout_ms, max_response_bytes: config.settings.max_response_bytes,
    });
    const texts = [CORPUS[0]!, secret];
    const url = `${printed.origin}${SEARCH_ENCODE_PATH}`;
    const unleased = await fetch(url, { method: "POST", body: JSON.stringify({ texts, max_tokens: CAP }) });
    expect(await refusedWith(unleased, 403)).toBe("LEASE_FORBIDDEN");
    const answered = SearchTextsResultSchema.parse(await (await fetch(url, {
      method: "POST", headers: { [SEARCH_LEASE_HEADER]: binding.lease, "Content-Type": "application/json" },
      body: JSON.stringify({ texts, max_tokens: CAP }),
    })).json());
    // A second process on the same machine writes the same bytes as this one.
    expect(answered.results).toEqual((await read(encode(makeApp(), texts))).results);
  } finally {
    await child.stdin.end();
  }
  expect(await child.exited).toBe(0);
  const log = await new Response(child.stderr).text();
  expect(log).toContain("search-encoder.request");
  expect(log).not.toContain(secret);
  expect(log).not.toContain(binding?.lease ?? "no binding was printed");
});
