import { describe, expect, test } from "bun:test";
import {
  aggregateInstruments, aggregateStageTimings, aggregateThroughput,
} from "../src/aggregate-day-metrics";

describe("daily console measurements", () => {
  test("retains nearest-rank instrument quartiles and interpolated stage timings", () => {
    const rows = [
      { hhem: "0.1", summarize_ms: "1" },
      { hhem: "0.3", summarize_ms: "2" },
      { hhem: "0.6", summarize_ms: "3" },
      { hhem: "0.9", summarize_ms: "4" },
      { hhem: "", summarize_ms: "" },
    ];
    expect(aggregateInstruments(rows)).toEqual([{
      column: "hhem",
      stat: { count: 4, total: 1.9, p25: 0.3, p50: 0.6, p75: 0.9, minimum: 0.1, maximum: 0.9 },
    }]);
    expect(aggregateStageTimings(rows)).toEqual([{
      stage: "summarize", timed: 4, sum_ms: 10, p50_ms: 2, p90_ms: 4, max_ms: 4,
    }]);
  });

  test("requires both token clocks and excludes cached input from the read rate", () => {
    const read = { prefill_ms: "1000", input_tokens: "10", cached_tokens: "3" };
    const cachedOnly = { prefill_ms: "1000", input_tokens: "5", cached_tokens: "5" };
    const write = { decode_ms: "500", output_tokens: "4" };
    expect(aggregateThroughput([read, cachedOnly])).toBeNull();
    expect(aggregateThroughput([read, cachedOnly, write])).toEqual({
      items: 1, prefill_ms: 1000, decode_ms: 500, input_tokens: 10,
      output_tokens: 4, cached_tokens: 3,
    });
  });

  test("does not revive the retired coherence instrument from historical rows", () => {
    const rows = [{ coherence: 0.8, hhem: 0.9 }];
    expect(aggregateInstruments(rows).map(entry => entry.column)).toEqual(["hhem"]);
  });
});
