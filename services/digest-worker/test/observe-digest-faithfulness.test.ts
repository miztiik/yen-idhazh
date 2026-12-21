/** Verify scored-call totals depend on actual matched response contexts. */
import { expect, test } from "bun:test";
import { createChildContext, createRootContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import { Binding, VERSION } from "@idhazh/faithfulness-scorer";
import { measureDigestOperations } from "../src/measure-digest-operations";
import { observeDigestFaithfulness } from "../src/observe-digest-faithfulness";
import {
  createDigestFaithfulnessRequest, DigestFaithfulnessUnavailable, requestDigestFaithfulness,
} from "../src/score-digest-faithfulness";

const binding = Binding.parse({
  version: VERSION, lease: "a".repeat(64), revision: "b".repeat(40), weights_sha256: "c".repeat(64),
  graph_sha256: "d".repeat(64), tokenizer_sha256: "e".repeat(64), request_timeout_ms: 1000,
  runtime: { bun: "1.3.0", onnxruntime: "1.30.0", tokenizers: "1.0.0" },
});

test("repeated traced scores form one measured total", async () => {
  const operation = createRootContext();
  const observations = measureDigestOperations(operation);
  for (let index = 0; index < 2; index += 1) {
    const result = await observeDigestFaithfulness({
      operation, observations, signal: new AbortController().signal,
      execute: async (request, received, onHttpDuration) => {
        expect(request.parentSpanId).toBe(operation.spanId);
        received(Response.json({ score: 0.7 }, { headers: writeTraceContext(createChildContext(request)) }));
        onHttpDuration(2.5);
        return 0.7;
      },
    });
    expect(result).toBe(0.7);
  }
  const result = observations.closeAvailable();
  expect(result.unavailable).toEqual([]);
  expect(result.totals).toHaveLength(1);
  expect(result.totals[0]).toMatchObject({
    task_name: "score-faithfulness-window",
    measurement: { outcome: "success", started_at: null, finished_at: null },
  });
});

test("unmatched or repeated response spans exclude the entire score total", async () => {
  const operation = createRootContext();
  const duplicate = createChildContext(operation);
  for (const kind of ["missing", "foreign", "echo", "duplicate"] as const) {
    const observations = measureDigestOperations(operation);
    for (let index = 0; index < 2; index += 1) {
      expect(await observeDigestFaithfulness({
        operation, observations, signal: new AbortController().signal,
        execute: async (request, received, onHttpDuration) => {
          const headers = kind === "duplicate" ? writeTraceContext(duplicate)
            : index === 0 ? writeTraceContext(createChildContext(request))
            : kind === "foreign" ? writeTraceContext(createRootContext())
            : kind === "echo" ? writeTraceContext(request)
            : {};
          received(Response.json({ score: 0.7 }, { headers }));
          onHttpDuration(2.5);
          return 0.7;
        },
      })).toBe(0.7);
    }
    expect(observations.closeAvailable()).toEqual({ totals: [], unavailable: ["score-faithfulness-window"] });
  }
});

test("records HTTP time from matched scorer responses without counting parsing", async () => {
  const parent = createRootContext();
  const observations = measureDigestOperations(parent);
  const requestSpans = new Set<string>();
  for (let index = 0; index < 2; index += 1) {
    const signal = new AbortController().signal;
    const result = await observeDigestFaithfulness({
      operation: parent, observations, signal,
      execute: async (operation, received, onHttpDuration) => {
        requestSpans.add(operation.spanId);
        const request = createDigestFaithfulnessRequest(
          "http://127.0.0.1:8797", binding, "source words", "summary words", signal, operation,
        );
        const times = [100, 110, 1000, 1017];
        return requestDigestFaithfulness({
          request, signal, maxResponseBytes: 1024, onResponse: received, onHttpDuration,
          now: () => { const time = times.shift(); if (time === undefined) throw new Error("Unexpected timing call"); return time; },
          transport: async (_url, init) => {
            expect(readTraceContext(init.headers)?.spanId).toBe(operation.spanId);
            return Response.json({ version: VERSION, score: 0.73 }, { headers: writeTraceContext(createChildContext(operation)) });
          },
        });
      },
    });
    expect(result).toBe(0.73);
  }
  expect(requestSpans.size).toBe(2);
  expect(observations.closeAvailable()).toMatchObject({
    unavailable: [], totals: [{ task_name: "score-faithfulness-window",
      measurement: { outcome: "success", elapsed_ms: 54 } }],
  });
});

test("records HTTP time separately when scorer responses fail", async () => {
  for (const [response, expectedDuration] of [
    [new Response("", { status: 503 }), 10],
    [new Response("{"), 27],
    [new Response("x".repeat(1025)), 27],
  ] as const) {
    const signal = new AbortController().signal;
    const request = createDigestFaithfulnessRequest(
      "http://127.0.0.1:8797", binding, "source words", "summary words", signal,
    );
    const times = [100, 110, 1000, 1017];
    let duration: number | undefined;
    await expect(requestDigestFaithfulness({
      request, signal, maxResponseBytes: 1024, transport: async () => response,
      now: () => { const time = times.shift(); if (time === undefined) throw new Error("Unexpected timing call"); return time; },
      onHttpDuration: elapsed => { duration = elapsed; },
    })).rejects.toBeInstanceOf(DigestFaithfulnessUnavailable);
    expect(duration).toBe(expectedDuration);
  }
});
