/** Verify trace-linked source-analysis timing at its response boundary. */
import { expect, test } from "bun:test";
import { createChildContext, createRootContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import { measureDigestOperations } from "../src/measure-digest-operations";
import { observeDigestTextAnalysis } from "../src/observe-digest-text-analysis";

const settings = {
  base_url: "http://127.0.0.1:3020", language: "en" as const,
  request_timeout_seconds: 1, max_response_bytes: 4096,
};
const payload = { features: [
  { feature: "entities", status: "complete", data: { mentions: [] } },
  { feature: "sentences", status: "complete", data: { sentences: [] } },
] };

test("source analysis propagates the Work trace and sums distinct returned operations", async () => {
  const parent = createRootContext();
  const observations = measureDigestOperations(parent);
  for (let index = 0; index < 2; index += 1) {
    const operation = createChildContext(parent);
    const times = [100, 110, 1000, 1017];
    const result = await observeDigestTextAnalysis({
      settings, text: "Recorded source.", signal: new AbortController().signal,
      operation, measurementOperation: operation, observations,
      now: () => { const time = times.shift(); if (time === undefined) throw new Error("Unexpected timing call"); return time; },
      transport: async (_url, init) => {
        expect(readTraceContext(init.headers)?.spanId).toBe(operation.spanId);
        return Response.json(payload, { headers: writeTraceContext(createChildContext(operation)) });
      },
    });
    expect(result.outcome).toBe("ok");
  }
  const result = observations.closeAvailable();
  expect(result.unavailable).toEqual([]);
  expect(result.totals).toHaveLength(1);
  expect(result.totals[0]).toMatchObject({
    task_name: "run-ner-spacy", measurement: { outcome: "success", started_at: null, finished_at: null },
  });
  expect(result.totals[0]!.measurement.elapsed_ms).toBe(54);
});

test("over-limit source analysis degrades and records the matched HTTP time", async () => {
  const parent = createRootContext();
  const operation = createChildContext(parent);
  const observations = measureDigestOperations(parent);
  const times = [100, 110, 1000, 1017];
  const result = await observeDigestTextAnalysis({
    settings: { ...settings, max_response_bytes: 1 }, text: "Recorded source.",
    signal: new AbortController().signal, operation, measurementOperation: operation, observations,
    now: () => { const time = times.shift(); if (time === undefined) throw new Error("Unexpected timing call"); return time; },
    transport: async () => Response.json(payload, { headers: writeTraceContext(createChildContext(operation)) }),
  });
  expect(result.outcome).toBe("malformed");
  expect(observations.closeAvailable()).toMatchObject({
    unavailable: [], totals: [{ task_name: "run-ner-spacy", measurement: { outcome: "error", elapsed_ms: 27 } }],
  });
});

test("missing, foreign, or echoed evidence excludes the total without changing content", async () => {
  const parent = createRootContext();
  for (const kind of ["missing", "foreign", "echo"] as const) {
    const observations = measureDigestOperations(parent);
    for (let index = 0; index < 2; index += 1) {
      const operation = createChildContext(parent);
      const result = await observeDigestTextAnalysis({
        settings, text: "Recorded source.", signal: new AbortController().signal,
        operation, measurementOperation: operation, observations,
        transport: async () => Response.json(payload, {
          headers: index === 0 ? writeTraceContext(createChildContext(operation))
            : kind === "foreign" ? writeTraceContext(createRootContext())
            : kind === "echo" ? writeTraceContext(operation) : {},
        }),
      });
      expect(result.outcome).toBe("ok");
    }
    expect(observations.closeAvailable()).toEqual({ totals: [], unavailable: ["run-ner-spacy"] });
  }
});

test("duplicate receiving spans exclude the total; a traced refusal records an error", async () => {
  const parent = createRootContext();
  const duplicate = createChildContext(parent);
  const observations = measureDigestOperations(parent);
  for (let index = 0; index < 2; index += 1) {
    const operation = createChildContext(parent);
    const result = await observeDigestTextAnalysis({
      settings, text: "Recorded source.", signal: new AbortController().signal,
      operation, measurementOperation: operation, observations,
      transport: async () => Response.json(payload, { headers: writeTraceContext(duplicate) }),
    });
    expect(result.outcome).toBe("ok");
  }
  expect(observations.closeAvailable()).toEqual({ totals: [], unavailable: ["run-ner-spacy"] });

  const refused = measureDigestOperations(parent);
  const refusedOperation = createChildContext(parent);
  const result = await observeDigestTextAnalysis({
    settings, text: "Recorded source.", signal: new AbortController().signal,
    operation: refusedOperation, measurementOperation: refusedOperation, observations: refused,
    transport: async () => new Response(null, {
      status: 503, headers: writeTraceContext(createChildContext(refusedOperation)),
    }),
  });
  expect(result.outcome).toBe("refused");
  expect(refused.closeAvailable().totals[0]?.measurement.outcome).toBe("error");
});
