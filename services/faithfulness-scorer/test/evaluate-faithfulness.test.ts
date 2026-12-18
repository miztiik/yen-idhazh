/** Do the 2026-12-17 evaluation routes enforce window planning, reuse, partial survival, and body-free safety? */
import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { createRootContext } from "@idhazh/common-contracts";
import { z } from "zod";
import {
  createFaithfulnessApp,
  EffectiveFaithfulnessSettingsSchema,
  ErrorDetailSchema,
  EVALUATE_FAITHFULNESS_PATH,
  EvaluateFaithfulnessRequestSchema,
  EvaluateFaithfulnessResultSchema,
  FAITHFULNESS_ERROR_POLICIES,
  FAITHFULNESS_HEALTH_PATH,
  FAITHFULNESS_SCHEMA_PATH,
  FaithfulnessErrorCodeSchema,
  FaithfulnessEvaluatorBindingSchema,
  FaithfulnessHealthSchema,
  FaithfulnessModelIdentitySchema,
  LEASE_HEADER,
  parseFaithfulnessSettings,
  planFaithfulnessWindows,
  SCORE_PATH,
} from "../src/index";
import {
  EffectiveFaithfulnessSettingsSchema as CallerEffectiveSettingsSchema,
  EVALUATE_FAITHFULNESS_PATH as CALLER_EVALUATE_PATH,
  EvaluateFaithfulnessRequestSchema as CallerRequestSchema,
  EvaluateFaithfulnessResultSchema as CallerResultSchema,
  FAITHFULNESS_ERROR_POLICIES as CALLER_ERROR_POLICIES,
  FAITHFULNESS_HEALTH_PATH as CALLER_HEALTH_PATH,
  FAITHFULNESS_LEASE_HEADER as CALLER_LEASE_HEADER,
  FaithfulnessErrorCodeSchema as CallerErrorCodeSchema,
  FaithfulnessErrorDetailSchema as CallerErrorDetailSchema,
  FaithfulnessEvaluatorBindingSchema as CallerBindingSchema,
  FaithfulnessHealthSchema as CallerHealthSchema,
  FaithfulnessModelIdentitySchema as CallerModelIdentitySchema,
} from "../../../tools/summary-eval/src/contracts/faithfulness-wire.schema";
import type { FaithfulnessModel } from "../src/load-faithfulness-model";

const HOST = "127.0.0.1:8797";
const ORIGIN = `http://${HOST}`;
const LEASE = "a".repeat(64);
const INSTANCE_ID = randomUUID();

const SAMPLE_MODEL_IDENTITY = FaithfulnessModelIdentitySchema.parse({
  checkpoint: "vectara/hallucination_evaluation_model",
  conversion: "FamiliarTools/HHEM-2.1-Open-onnx",
  foundation: "google/flan-t5-base",
  revision: "d".repeat(40),
  weights_sha256: "1".repeat(64),
  graph_sha256: "2".repeat(64),
  tokenizer_sha256: "3".repeat(64),
  runtime_versions: {
    bun: "1.3.13",
    onnxruntime: "1.31.1",
    tokenizers: "1.0.0",
  },
});

function buildSettings(overrides?: {
  maxRequestBytes?: number;
  bodyReadTimeoutMs?: number;
  requestTimeoutMs?: number;
  queueCapacity?: number;
  waitTimeoutMs?: number;
  chunkWords?: number;
  chunkOverlapWords?: number;
  maxWindows?: number;
}) {
  return parseFaithfulnessSettings({
    version: "2026-12-17",
    checkpoint: "vectara/hallucination_evaluation_model",
    conversion: "FamiliarTools/HHEM-2.1-Open-onnx",
    foundation: "google/flan-t5-base",
    max_artifact_bytes: 500000000,
    max_tokenizer_bytes: 5000000,
    metadata_timeout_seconds: 180,
    execution: {
      threads: 2,
      max_request_bytes: overrides?.maxRequestBytes ?? 4096,
      body_read_timeout_ms: overrides?.bodyReadTimeoutMs ?? 500,
      request_timeout_ms: overrides?.requestTimeoutMs ?? 5000,
    },
    queue: {
      capacity: overrides?.queueCapacity ?? 2,
      wait_timeout_ms: overrides?.waitTimeoutMs ?? 500,
      retry_after_seconds: 2,
    },
    scoring: {
      chunk_words: overrides?.chunkWords ?? 4,
      chunk_overlap_words: overrides?.chunkOverlapWords ?? 1,
      max_windows_per_comparison: overrides?.maxWindows ?? 8,
    },
    response: {
      hhem_full: false,
      include_window_details: false,
    },
  });
}

function createRecordedModel(
  scoresByWindow: ReadonlyMap<string, number | (() => Promise<number>)>,
  calls: string[] = [],
): FaithfulnessModel {
  return {
    async score(source, summary) {
      calls.push(`${source} => ${summary}`);
      const entry = scoresByWindow.get(source);
      if (typeof entry === "function") return entry();
      if (typeof entry === "number") return entry;
      return 0.5;
    },
    async close() {},
  };
}

function authorizedJsonRequest(path: string, body: unknown, extraHeaders?: Record<string, string>) {
  return new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: {
      host: HOST,
      "content-type": "application/json; charset=utf-8",
      [LEASE_HEADER]: LEASE,
      ...extraHeaders,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("planFaithfulnessWindows", () => {
  test("preserves exact short source text and anchors the final window on long inputs", () => {
    const untouched = "  one   two\nthree  ";
    const single = planFaithfulnessWindows(untouched, 4, 1, 8);
    expect(single).toEqual([{ index: 0, start_word: 0, end_word: 3, text: untouched }]);

    // 11 words with size=4, overlap=1 (step=3): starts at 0, 3, 6, and anchored 7.
    const words = Array.from({ length: 11 }, (_, idx) => `w${idx}`).join("   ");
    const planned = planFaithfulnessWindows(words, 4, 1, 8);
    expect(planned.map(w => [w.index, w.start_word, w.end_word, w.text])).toEqual([
      [0, 0, 4, "w0 w1 w2 w3"],
      [1, 3, 7, "w3 w4 w5 w6"],
      [2, 6, 10, "w6 w7 w8 w9"],
      [3, 7, 11, "w7 w8 w9 w10"],
    ]);

    expect(() => planFaithfulnessWindows(words, 4, 1, 3)).toThrow("WINDOW_LIMIT_EXCEEDED");
  });
});

describe("2026-12-17 request, schema, and result contracts", () => {
  test("rejects explicit null on every optional control and omits null in JSON Schema", async () => {
    const base = { source_text: "Alpha beta.", summary_text: "Alpha." };
    for (const field of [
      "full_source_text",
      "hhem_full",
      "include_window_details",
      "chunk_words",
      "chunk_overlap_words",
      "request_id",
      "correlation_id",
    ]) {
      expect(EvaluateFaithfulnessRequestSchema.safeParse({ ...base, [field]: null }).success).toBe(false);
    }

    const app = createFaithfulnessApp({
      model: createRecordedModel(new Map()),
      lease: LEASE,
      host: HOST,
      context: createRootContext(),
      settings: buildSettings(),
      modelIdentity: SAMPLE_MODEL_IDENTITY,
      serviceInstanceId: INSTANCE_ID,
      pid: process.pid,
    });
    const response = await app.fetch(new Request(`${ORIGIN}${FAITHFULNESS_SCHEMA_PATH}`, {
      headers: { host: HOST, [LEASE_HEADER]: LEASE },
    }));
    expect(response.status).toBe(200);
    const openapi = await response.json() as {
      openapi: string;
      components: { schemas: Record<string, { version?: string; properties?: Record<string, unknown> }> };
    };
    expect(openapi.openapi).toBe("3.1.0");
    const reqSchema = openapi.components.schemas.EvaluateFaithfulnessRequest!;
    expect(reqSchema.version).toBe("2026-12-17");
    expect(JSON.stringify(reqSchema.properties?.hhem_full)).not.toContain("null");
    await app.close();
  });
});

describe("createFaithfulnessApp unified 2026-12-16 and 2026-12-17 routes", () => {
  test("reduces multi-window max scores, reuses identical full sources, and preserves 2026-12-16 window scoring", async () => {
    const calls: string[] = [];
    const scores = new Map<string, number>([
      ["w0 w1 w2 w3", 0.25],
      ["w3 w4 w5 w6", 0.91],
      ["w4 w5 w6 w7", 0.42],
      ["f0 f1 f2 f3", 0.61],
    ]);
    const app = createFaithfulnessApp({
      model: createRecordedModel(scores, calls),
      lease: LEASE,
      host: HOST,
      context: createRootContext(),
      settings: buildSettings({ chunkWords: 4, chunkOverlapWords: 1 }),
      modelIdentity: SAMPLE_MODEL_IDENTITY,
      serviceInstanceId: INSTANCE_ID,
      pid: process.pid,
    });

    // 1. Existing 2026-12-16 digest window route remains unchanged.
    const windowRes = await app.fetch(authorizedJsonRequest(SCORE_PATH, {
      source_text: "w3 w4 w5 w6",
      summary_text: "Summary.",
    }));
    expect(windowRes.status).toBe(200);
    expect(await windowRes.json()).toEqual({ version: "2026-12-16", score: 0.91 });

    // 2. Multi-window evaluation with distinct full_source_text and window_details.
    calls.length = 0;
    const reqId = "12345678-1234-4234-A234-123456789ABC";
    const corrId = "87654321-4321-4321-8321-cba987654321";
    const distinctRes = await app.fetch(authorizedJsonRequest(EVALUATE_FAITHFULNESS_PATH, {
      source_text: "w0 w1 w2 w3 w4 w5 w6 w7",
      full_source_text: "f0 f1 f2 f3",
      summary_text: "Summary.",
      hhem_full: true,
      include_window_details: true,
      request_id: reqId,
      correlation_id: corrId,
    }));
    expect(distinctRes.status).toBe(200);
    const distinct = EvaluateFaithfulnessResultSchema.parse(await distinctRes.json());
    expect(distinct.status).toBe("complete");
    expect(distinct.request_id).toBe(reqId);
    expect(distinct.correlation_id).toBe(corrId);
    expect(distinct.hhem).toBe(0.91);
    expect(distinct.hhem_full).toBe(0.61);
    expect(distinct.hhem_delta).toBeCloseTo(0.30, 12);
    expect(distinct.windows).toEqual({
      primary: { planned: 3, scored: 3 },
      full: { planned: 1, scored: 1 },
      full_reused_primary: false,
    });
    expect(distinct.window_details?.primary.map(d => d.score)).toEqual([0.25, 0.91, 0.42]);
    expect(distinct.window_details?.full?.map(d => d.score)).toEqual([0.61]);
    expect(calls.length).toBe(4);

    // 3. Identical source_text === full_source_text reuses primary with zero extra model calls.
    calls.length = 0;
    const sameSource = "w0 w1 w2 w3 w4 w5 w6 w7";
    const reusedRes = await app.fetch(authorizedJsonRequest(EVALUATE_FAITHFULNESS_PATH, {
      source_text: sameSource,
      full_source_text: sameSource,
      summary_text: "Summary.",
      hhem_full: true,
      include_window_details: true,
    }));
    expect(reusedRes.status).toBe(200);
    const reused = EvaluateFaithfulnessResultSchema.parse(await reusedRes.json());
    expect(reused.status).toBe("complete");
    expect(reused.windows).toEqual({
      primary: { planned: 3, scored: 3 },
      full: { planned: 3, scored: 0 },
      full_reused_primary: true,
    });
    expect(reused.hhem_full).toBe(0.91);
    expect(reused.hhem_delta).toBe(0);
    expect(reused.timings_ms.full_scoring).toBeNull();
    expect(reused.window_details?.full).toEqual(reused.window_details?.primary);
    expect(calls.length).toBe(3);
    await app.close();
  });

  test("preserves completed primary score as partial when full comparison fails and keeps health non-blocking", async () => {
    let releaseFull!: () => void;
    const fullStarted = new Promise<void>(resolve => {
      releaseFull = resolve;
    });
    let allowReject!: () => void;
    const gateReject = new Promise<void>(resolve => {
      allowReject = resolve;
    });

    const scores = new Map<string, number | (() => Promise<number>)>([
      ["primary text", 0.84],
      ["failing full text", async () => {
        releaseFull();
        await gateReject;
        throw new Error("Synthetic native failure");
      }],
    ]);
    const app = createFaithfulnessApp({
      model: createRecordedModel(scores),
      lease: LEASE,
      host: HOST,
      context: createRootContext(),
      settings: buildSettings(),
      modelIdentity: SAMPLE_MODEL_IDENTITY,
      serviceInstanceId: INSTANCE_ID,
      pid: process.pid,
    });

    const evalPromise = app.fetch(authorizedJsonRequest(EVALUATE_FAITHFULNESS_PATH, {
      source_text: "primary text",
      full_source_text: "failing full text",
      summary_text: "summary",
      hhem_full: true,
      include_window_details: true,
    }));

    await fullStarted;
    // Health remains immediately available while inference is active.
    const healthDuring = await app.fetch(new Request(`${ORIGIN}${FAITHFULNESS_HEALTH_PATH}`, {
      headers: { host: HOST, [LEASE_HEADER]: LEASE },
    }));
    expect(healthDuring.status).toBe(200);
    const parsedHealth = FaithfulnessHealthSchema.parse(await healthDuring.json());
    expect(parsedHealth.status).toBe("ready");

    allowReject();
    const partialRes = await evalPromise;
    expect(partialRes.status).toBe(500);
    const partial = EvaluateFaithfulnessResultSchema.parse(await partialRes.json());
    expect(partial.status).toBe("partial");
    expect(partial.hhem).toBe(0.84);
    expect(partial.hhem_full).toBeNull();
    expect(partial.hhem_delta).toBeNull();
    expect(partial.errors[0]?.code).toBe("MODEL_SCORING_FAILED");
    expect(partial.errors[0]?.phase).toBe("full");

    // After model failure, health reports 503 failed.
    const healthAfter = await app.fetch(new Request(`${ORIGIN}${FAITHFULNESS_HEALTH_PATH}`, {
      headers: { host: HOST, [LEASE_HEADER]: LEASE },
    }));
    expect(healthAfter.status).toBe(503);
    await app.close();
  });

  test("enforces media, byte-limit, auth, and validation refusals without leaking canary text", async () => {
    const app = createFaithfulnessApp({
      model: createRecordedModel(new Map()),
      lease: LEASE,
      host: HOST,
      context: createRootContext(),
      settings: buildSettings({ maxRequestBytes: 256 }),
      modelIdentity: SAMPLE_MODEL_IDENTITY,
      serviceInstanceId: INSTANCE_ID,
      pid: process.pid,
    });

    // Unknown property with canary text must not echo the unknown key or canary value.
    const unknownKeyRes = await app.fetch(authorizedJsonRequest(EVALUATE_FAITHFULNESS_PATH, {
      source_text: "PrivateSourceCanary",
      summary_text: "PrivateSummaryCanary",
      SecretUnknownKeyCanary: "DoNotEchoCanary",
    }));
    expect(unknownKeyRes.status).toBe(400);
    const unknownKeyText = await unknownKeyRes.text();
    expect(unknownKeyText).not.toContain("Canary");
    const unknownKeyResult = EvaluateFaithfulnessResultSchema.parse(JSON.parse(unknownKeyText));
    expect(unknownKeyResult.errors[0]?.code).toBe("INVALID_REQUEST");
    expect(unknownKeyResult.errors[0]?.field).toBeNull();

    // Oversized body returns structured 413 EvaluateFaithfulnessResult JSON.
    const bigRes = await app.fetch(authorizedJsonRequest(EVALUATE_FAITHFULNESS_PATH, {
      source_text: `PrivateSourceCanary ${"x".repeat(400)}`,
      summary_text: "Summary",
    }));
    expect(bigRes.status).toBe(413);
    const bigBody = EvaluateFaithfulnessResultSchema.parse(await bigRes.json());
    expect(bigBody.errors[0]?.code).toBe("BODY_TOO_LARGE");

    // Content-Encoding refused with 415 UNSUPPORTED_MEDIA.
    const gzipRes = await app.fetch(authorizedJsonRequest(
      EVALUATE_FAITHFULNESS_PATH,
      { source_text: "a", summary_text: "b" },
      { "content-encoding": "gzip" },
    ));
    expect(gzipRes.status).toBe(415);
    expect(EvaluateFaithfulnessResultSchema.parse(await gzipRes.json()).errors[0]?.code).toBe("UNSUPPORTED_MEDIA");

    // Missing lease refused with 403 LEASE_FORBIDDEN.
    const unleasedRes = await app.fetch(new Request(`${ORIGIN}${EVALUATE_FAITHFULNESS_PATH}`, {
      method: "POST",
      headers: { host: HOST, "content-type": "application/json" },
      body: JSON.stringify({ source_text: "a", summary_text: "b" }),
    }));
    expect(unleasedRes.status).toBe(403);
    expect(EvaluateFaithfulnessResultSchema.parse(await unleasedRes.json()).errors[0]?.code).toBe("LEASE_FORBIDDEN");

    // Browser Origin refused with 403 ORIGIN_FORBIDDEN.
    const browserRes = await app.fetch(authorizedJsonRequest(
      EVALUATE_FAITHFULNESS_PATH,
      { source_text: "a", summary_text: "b" },
      { origin: "https://example.invalid" },
    ));
    expect(browserRes.status).toBe(403);
    expect(EvaluateFaithfulnessResultSchema.parse(await browserRes.json()).errors[0]?.code).toBe("ORIGIN_FORBIDDEN");

    await app.close();
  });

  test("holds @idhazh/summary-eval faithfulness wire copy in exact JSON Schema and vocabulary parity", () => {
    expect(CALLER_EVALUATE_PATH).toBe(EVALUATE_FAITHFULNESS_PATH);
    expect(CALLER_HEALTH_PATH).toBe(FAITHFULNESS_HEALTH_PATH);
    expect(CALLER_LEASE_HEADER).toBe(LEASE_HEADER);
    expect(CallerErrorCodeSchema.options).toEqual(FaithfulnessErrorCodeSchema.options);
    expect(CALLER_ERROR_POLICIES).toEqual(FAITHFULNESS_ERROR_POLICIES);

    expect(z.toJSONSchema(CallerRequestSchema, { io: "input" })).toEqual(
      z.toJSONSchema(EvaluateFaithfulnessRequestSchema, { io: "input" }),
    );
    expect(z.toJSONSchema(CallerEffectiveSettingsSchema)).toEqual(
      z.toJSONSchema(EffectiveFaithfulnessSettingsSchema),
    );
    expect(z.toJSONSchema(CallerModelIdentitySchema)).toEqual(
      z.toJSONSchema(FaithfulnessModelIdentitySchema),
    );
    expect(z.toJSONSchema(CallerErrorDetailSchema)).toEqual(
      z.toJSONSchema(ErrorDetailSchema),
    );
    expect(z.toJSONSchema(CallerResultSchema)).toEqual(
      z.toJSONSchema(EvaluateFaithfulnessResultSchema),
    );
    expect(z.toJSONSchema(CallerHealthSchema)).toEqual(
      z.toJSONSchema(FaithfulnessHealthSchema),
    );
    expect(z.toJSONSchema(CallerBindingSchema)).toEqual(
      z.toJSONSchema(FaithfulnessEvaluatorBindingSchema),
    );
  });
});
