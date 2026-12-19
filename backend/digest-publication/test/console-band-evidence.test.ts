import { expect, test } from "bun:test";
import { HostFingerprintRowSchema } from "../../../packages/common-contracts/src/schemas/host-fingerprint.schema";
import { consoleBandFeedTrouble, type ConsoleBandFeed } from "../src/console-band-feed";
import { consoleBandMachineFacts } from "../src/console-band-machine";
import { consoleBandFixed } from "../src/console-band-format";
import { composeConsoleBand, type ConsoleBandInputs } from "../src/console-band-compose";
import { judgementCandidates, number, voicesCandidates } from "../src/console-band-candidates";

function feed(run: number, outcome: ConsoleBandFeed["outcome"], checked: string, items = 0): ConsoleBandFeed {
  return { date: "2026-01-02", run_id: `2026-01-02-${run}`, feed_id: "feed", checked_at: checked, outcome, items };
}
test("settlement preserves an answer, and incomplete or overlapping history cannot prove a rest", () => {
  const rows = [
    feed(1, "blocked", "2026-01-02T00:00:00Z"),
    feed(2, "blocked", "2026-01-02T00:00:02Z"),
  ];
  expect(consoleBandFeedTrouble(rows, 2, true)).toEqual({ rested: 1, failed: 0, unread: 0, runs: 2 });
  expect(consoleBandFeedTrouble(rows, 2, false)).toEqual({ rested: 0, failed: 1, unread: 0, runs: 2 });
  const retry = [...rows, feed(1, "ok", "2026-01-02T00:00:00.500Z", 1)];
  expect(consoleBandFeedTrouble(retry, 2, true)).toEqual({ rested: 0, failed: 1, unread: 0, runs: 2 });
  const tied = [feed(1, "ok", "2026-01-02T00:00:00Z", 1), feed(2, "blocked", "2026-01-02T00:00:00.500Z")];
  expect(consoleBandFeedTrouble(tied, 1, true)).toEqual({ rested: 0, failed: 1, unread: 0, runs: 2 });
});
test("host rows reject conflicting shards without hiding a previous usable run", () => {
  const host = (run: number, shard: number, cpu: string) => HostFingerprintRowSchema.parse({
    date: "2026-01-02", run_id: `2026-01-02-${run}`, shard, cpu_model: cpu,
  });
  const rows = [
    { host: host(1, 0, "a"), totals: { tokens: 100, seconds: 1 } },
    { host: host(1, 1, "b"), totals: { tokens: 50, seconds: 1 } },
    { host: host(2, 0, "a"), totals: null },
    { host: host(2, 0, "b"), totals: null },
  ];
  expect(consoleBandMachineFacts(rows, { "2026-01-02-1": 3, "2026-01-02-2": 1 })).toEqual({
    refused: 1, shards: 3, reported: 2, read_spread: 2, read_shards: 2,
  });
});
test("fixed-point prose uses Python's binary tie-to-even formatting", () => {
  expect(consoleBandFixed(2.5, 0)).toBe("2");
  expect(consoleBandFixed(3.5, 0)).toBe("4");
  expect(consoleBandFixed(2.675, 2)).toBe("2.67");
  expect(number("١_٢.٥e-1")).toBe(1.25);
  expect(number("1__2")).toBeNull();
  expect(number("Infinity")).toBeNull();
});
test("source decisions use publications plus source failures and exclude retired feeds", () => {
  const found = voicesCandidates([
    { retired: false, reliability_reads: 3, reliability: 0.5, publications: 28, source_failures: 2 },
    { retired: false, reliability_reads: 0, reliability: 1, publications: 2, source_failures: 1 },
    { retired: true, reliability_reads: 3, reliability: 0.5, publications: 0, source_failures: 0 },
  ], 0.5, 30);
  expect(found.map(candidate => candidate.text)).toEqual([
    "1 feed discounted to the floor", "1 of 2 sources too thin to judge",
  ]);
  expect(found[0]?.sentence).toBe("1 feed scored at the 50% floor, so the ranker discounts everything it carries as far as it can.");
  expect(judgementCandidates({ gate: 0 }, 0, 1)[0]?.severity).toBe(3);
});
test("configured window rejects dates outside its explicit named cover", () => {
  const inputs: ConsoleBandInputs = {
    generatedAt: "2026-01-02T12:00:00Z", anchor: "2026-01-02", first: "2025-12-31", windowDays: 2,
    manifests: [], metrics: [], predecessorInputs: {}, checkerVersions: {},
    feeds: [], feedHistoryComplete: true, healthRows: [], hostReadings: [],
    sources: [], declineRates: {}, successFloorPct: 70, quarantineAfter: 5,
    reliabilityFloor: 0.5, minimumDecisions: 30, declineRateFloor: 0,
    declineRateCeiling: 1, compactionLagDays: 0, rowsUncompacted: 0, coversThrough: null,
  };
  expect(() => composeConsoleBand(inputs)).toThrow("first day");
});
