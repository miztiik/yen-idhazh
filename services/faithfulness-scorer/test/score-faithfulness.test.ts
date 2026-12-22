/** Does the converted model reproduce the recorded scores through real inference? */
import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createRootContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import { AssetReceipt, LEASE_HEADER, SCORE_PATH } from "../src/declare-faithfulness-api";
import {
  EVALUATE_FAITHFULNESS_PATH,
  EvaluateFaithfulnessResultSchema,
  FAITHFULNESS_HEALTH_PATH,
  FAITHFULNESS_SCHEMA_PATH,
  FaithfulnessHealthSchema,
} from "../src/declare-faithfulness-evaluation";
import { loadFaithfulnessModel } from "../src/load-faithfulness-model";
import { readFaithfulnessAsset } from "../src/read-faithfulness-assets";
import { startStandaloneFaithfulnessServer } from "../src/start-faithfulness-server";
import { superviseFaithfulnessScorer } from "../src/supervise-faithfulness-scorer";

const fixtures = fileURLToPath(new URL("../../../tests/fixtures/hhem-evaluator/", import.meta.url));
const root = fileURLToPath(new URL("../../../", import.meta.url));

test("the native model reproduces the recorded HHEM scores", async () => {
  const [inputs, recorded, receipt, configuration] = await Promise.all([
    Bun.file(join(fixtures, "model-inputs.json")).json(),
    Bun.file(join(fixtures, "model-predictions.json")).json(),
    Bun.file(join(root, "backend/var/faithfulness-scorer/verified-assets.json")).json(),
    Bun.file(join(root, "config/idhazh.json")).json(),
  ]);
  const assets = AssetReceipt.parse(receipt);
  const predictions = new Map(recorded.cases.map(
    (item: { id: string; score: number }) => [item.id, item.score] as const,
  ));
  const [graph, tokenizer] = await Promise.all([
    readFaithfulnessAsset(root, assets.graph, assets.graph_sha256),
    readFaithfulnessAsset(root, assets.tokenizer, assets.tokenizer_sha256),
  ]);
  const model = await loadFaithfulnessModel(graph, tokenizer, assets.execution.threads);
  const { band_high_min: high, band_medium_min: medium } = configuration.evaluation;
  const band = (score: number) => score >= high ? "high" : score >= medium ? "medium" : "low";
  try {
    expect(inputs.cases.length).toBeGreaterThan(0);
    for (const { id, source_text, summary_text } of inputs.cases) {
      const expected = predictions.get(id);
      if (typeof expected !== "number") throw new Error(`Missing recorded score for ${id}`);
      const score = await model.score(source_text, summary_text);
      expect(Math.abs(score - expected)).toBeLessThan(1e-6);
      expect(band(score)).toBe(band(expected));
    }
  } finally {
    await model.close();
  }
});

test("standalone faithfulness server serves real 2026-12-17 evaluation, health, schema, and 2026-12-16 window routes", async () => {
  const [inputs, recorded] = await Promise.all([
    Bun.file(join(fixtures, "model-inputs.json")).json(),
    Bun.file(join(fixtures, "model-predictions.json")).json(),
  ]);
  const supported = inputs.cases.find((item: { id: string }) => item.id === "supported");
  const contradicted = inputs.cases.find((item: { id: string }) => item.id === "contradicted");
  const expectedSupported = recorded.cases.find((item: { id: string }) => item.id === "supported").score;
  const expectedContradicted = recorded.cases.find((item: { id: string }) => item.id === "contradicted").score;

  const server = await startStandaloneFaithfulnessServer({
    root,
    portOverride: 0,
    bindingPath: null,
  });
  try {
    const authHeaders = { [LEASE_HEADER]: server.binding.lease };

    const healthRes = await fetch(`${server.origin}${FAITHFULNESS_HEALTH_PATH}`, { headers: authHeaders });
    expect(healthRes.status).toBe(200);
    const health = FaithfulnessHealthSchema.parse(await healthRes.json());
    expect(health.status).toBe("ready");
    expect(health.model).toEqual(server.binding.model);

    const schemaRes = await fetch(`${server.origin}${FAITHFULNESS_SCHEMA_PATH}`, { headers: authHeaders });
    expect(schemaRes.status).toBe(200);
    const schema = await schemaRes.json() as { openapi: string };
    expect(schema.openapi).toBe("3.1.0");

    const evalRes = await fetch(`${server.origin}${EVALUATE_FAITHFULNESS_PATH}`, {
      method: "POST",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({
        source_text: supported.source_text,
        full_source_text: supported.source_text,
        summary_text: supported.summary_text,
        hhem_full: true,
        include_window_details: true,
      }),
    });
    expect(evalRes.status).toBe(200);
    const evaluated = EvaluateFaithfulnessResultSchema.parse(await evalRes.json());
    expect(evaluated.status).toBe("complete");
    expect(evaluated.windows.full_reused_primary).toBe(true);
    expect(Math.abs((evaluated.hhem ?? 0) - expectedSupported)).toBeLessThan(1e-6);
    expect(evaluated.hhem_delta).toBe(0);

    const parent = createRootContext({ traceState: "test=value" });
    const windowRes = await fetch(`${server.origin}${SCORE_PATH}`, {
      method: "POST",
      headers: { ...authHeaders, "Content-Type": "application/json", ...writeTraceContext(parent) },
      body: JSON.stringify({
        source_text: contradicted.source_text,
        summary_text: contradicted.summary_text,
      }),
    });
    expect(windowRes.status).toBe(200);
    const received = readTraceContext({
      traceparent: windowRes.headers.get("traceparent") ?? undefined,
      tracestate: windowRes.headers.get("tracestate") ?? undefined,
    });
    expect(received?.traceId).toBe(parent.traceId);
    expect(received?.spanId).not.toBe(parent.spanId);
    expect(received?.traceState).toBe(parent.traceState);
    const windowScore = await windowRes.json() as { version: string; score: number };
    expect(windowScore.version).toBe("2026-12-16");
    expect(Math.abs(windowScore.score - expectedContradicted)).toBeLessThan(1e-6);
  } finally {
    await server.stop();
  }

  const evidenceDir = await mkdtemp(join(root, "backend/var/faithfulness-scorer/test-run-"));
  try {
    const supervisedScore = await superviseFaithfulnessScorer({
      root,
      directory: relative(root, evidenceDir).replaceAll("\\", "/"),
      async request(binding, signal) {
        const response = await fetch(`${binding.origin}${EVALUATE_FAITHFULNESS_PATH}`, {
          method: "POST",
          signal,
          headers: {
            "Content-Type": "application/json",
            [LEASE_HEADER]: binding.lease,
          },
          body: JSON.stringify({
            source_text: supported.source_text,
            summary_text: supported.summary_text,
          }),
        });
        expect(response.status).toBe(200);
        const body = EvaluateFaithfulnessResultSchema.parse(await response.json());
        expect(body.service_instance_id).toBe(binding.service_instance_id);
        expect(body.pid).toBe(binding.pid);
        return body.hhem ?? 0;
      },
    });
    expect(Math.abs(supervisedScore - expectedSupported)).toBeLessThan(1e-6);
    expect(await Bun.file(join(evidenceDir, "hono-server-faithfulness-scorer.json")).exists()).toBe(true);
  } finally {
    await rm(evidenceDir, { recursive: true, force: true });
  }
});
