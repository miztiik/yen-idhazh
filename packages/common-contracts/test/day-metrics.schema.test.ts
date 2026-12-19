/** Does native day-metrics validation preserve its recorded wire contract? */
import { expect, test } from "bun:test";
import {
  DAY_METRICS_VERSION, DayMetricsSchema, serializeDayMetrics,
} from "../src/schemas/day-metrics.schema";

function distribution(total: number) {
  return {
    count: 1,
    total,
    p25: total,
    p50: total,
    p75: total,
    minimum: total,
    maximum: total,
  };
}

function currentDay() {
  return {
    date: "2026-12-19",
    revision: 2,
    runs: 2,
    model_id: "summary-model",
    items_published: 1,
    items_planned: 1,
    items_failed: 0,
    visuals_rendered: 0,
    items_truncated: 0,
    summaries_scored: 1,
    extraction_suspect: 0,
    sources_present: 1,
    instruments: [{ column: "hhem", stat: distribution(1) }],
    sources: [{ source_id: "news-source", published: 1, truncated: 0 }],
    stage_timing: [{ stage: "visual", timed: 0 }],
  };
}

test("day metrics supplies the recorded defaults and keeps historical label similarity readable", () => {
  const historical = {
    ...currentDay(),
    version: "2026-09-29",
    label_similarity: {
      taxonomy_digest: "a".repeat(64),
      encoder_ref: "sentence-encoder/2026-08-01",
      nearest: distribution(0.75),
    },
  };
  const parsed = DayMetricsSchema.parse(historical);

  expect(parsed.version).toBe("2026-09-29");
  expect(parsed.throughput).toBeNull();
  expect(parsed.addresses_considered).toBeNull();
  expect(parsed.extraction).toBeNull();
  expect(parsed.label_similarity?.nearest.total).toBe(0.75);
  expect(DayMetricsSchema.parse(parsed)).toEqual(parsed);

  const minimal = DayMetricsSchema.parse({
    date: "2026-12-19",
    revision: 1,
    runs: 1,
    model_id: "summary-model",
    items_published: 0,
    items_planned: 0,
    items_failed: 0,
    visuals_rendered: 0,
    items_truncated: 0,
    summaries_scored: 0,
    extraction_suspect: 0,
    sources_present: 0,
  });
  expect(minimal).toMatchObject({
    version: DAY_METRICS_VERSION,
    addresses_considered: null,
    throughput: null,
    stage_timing: [],
    instruments: [],
    sources: [],
    extraction: null,
    label_similarity: null,
  });
});

test("day metrics reads named retired keys and renamed eval instruments only", () => {
  const raw = {
    ...currentDay(),
    pipeline_fingerprint: "retired",
    bands: { high: 1 },
    reasons: { faithfulness: 1 },
    determinism_violations: 2,
    instruments: [
      { column: "source_word_count", stat: distribution(4) },
      { column: "source_seen_word_count", stat: distribution(5) },
      { column: "summary_word_count", stat: distribution(6) },
      { column: "coverage", stat: distribution(7) },
      { column: "coherence", stat: distribution(0.8) },
    ],
    sources: [{ source_id: "news-source", published: 1, truncated: 0, doubted: 3 }],
  };
  const parsed = DayMetricsSchema.parse(raw);

  expect(parsed.instruments.map(entry => entry.column)).toEqual([
    "source_words_before_cap", "source_words", "summary_words",
  ]);
  expect(parsed.sources[0]).not.toHaveProperty("doubted");
  expect(parsed).not.toHaveProperty("pipeline_fingerprint");
  expect(parsed).not.toHaveProperty("bands");
  expect(parsed).not.toHaveProperty("reasons");
  expect(parsed).not.toHaveProperty("determinism_violations");
  expect(raw.sources[0]).toHaveProperty("doubted", 3);
  expect(DayMetricsSchema.safeParse({ ...currentDay(), unexpected: true }).success).toBe(false);
});

test("day metrics enforces timing, distribution, extraction and day-level invariants", () => {
  const day = currentDay();
  expect(DayMetricsSchema.safeParse({
    ...day,
    stage_timing: [{ stage: "visual", timed: 1, sum_ms: 2, p50_ms: 3, p90_ms: 4, max_ms: 4 }],
  }).success).toBe(false);
  expect(DayMetricsSchema.safeParse({
    ...day,
    instruments: [{ column: "hhem", stat: { ...distribution(1), p50: 2 } }],
  }).success).toBe(false);
  expect(DayMetricsSchema.safeParse({
    ...day,
    extraction: {
      items: 1,
      span_integrity_pass: 0,
      elements_found: 0,
      chartable: 1,
      narrative: 0,
      unclassified: 0,
      chartable_published: 0,
      chartable_charted: 0,
    },
  }).success).toBe(false);
  expect(DayMetricsSchema.safeParse({
    ...day,
    sources: [{ source_id: "news-source", published: 0, truncated: 0 }],
  }).success).toBe(false);
});

test("day metrics writes canonical records without the historical diagnostic", () => {
  const input = {
    ...currentDay(),
    label_similarity: {
      taxonomy_digest: "b".repeat(64),
      encoder_ref: "sentence-encoder/2026-08-01",
      nearest: distribution(1),
    },
  };
  const serialized = serializeDayMetrics(input);
  const written = JSON.parse(serialized) as Record<string, unknown>;

  expect(serialized.endsWith("\n")).toBe(true);
  expect(serialized).toContain('"total": 1.0');
  expect(written).not.toHaveProperty("label_similarity");
  expect(DayMetricsSchema.parse(written).instruments[0]?.stat.total).toBe(1);
  expect(serializeDayMetrics(written)).toBe(serialized);
});

