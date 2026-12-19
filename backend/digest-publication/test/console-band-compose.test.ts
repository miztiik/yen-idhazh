import { expect, test } from "bun:test";
import { RunManifestSchema } from "../../../packages/common-contracts/src/schemas/digest-run-manifest.schema";
import { DayMetricsSchema } from "../../../packages/common-contracts/src/schemas/day-metrics.schema";
import { ItemHealthRowSchema } from "../../../packages/common-contracts/src/schemas/item-health-row.schema";
import { composeConsoleBand, type ConsoleBandInputs } from "../src/console-band-compose";

const empty: ConsoleBandInputs = {
  generatedAt: "2026-01-02T12:00:00Z", anchor: "2026-01-02", windowDays: 2, first: "2026-01-01",
  manifests: [], metrics: [], predecessorInputs: {}, checkerVersions: {},
  feeds: [], feedHistoryComplete: true, healthRows: [], hostReadings: [],
  sources: [], declineRates: {}, successFloorPct: 70, quarantineAfter: 5,
  reliabilityFloor: 0.5, minimumDecisions: 30, declineRateFloor: 0,
  declineRateCeiling: 1, compactionLagDays: 0, rowsUncompacted: 0, coversThrough: null,
};

function manifest(date: string, status: "completed" | "partial", succeeded: number, failed: number, bytes: number) {
  return RunManifestSchema.parse({ date, runs: [{
    run_id: `${date}-1`, n: 1, started_at: `${date}T00:00:00Z`, completed_at: `${date}T00:10:00Z`,
    status, commit_sha: "a".repeat(40), runner: "runner", items_planned: succeeded + failed,
    items_succeeded: succeeded, items_failed: failed, site_bytes: bytes, site_files: 1,
  }] });
}
const metrics = DayMetricsSchema.parse({
  date: "2026-01-02", revision: 1, runs: 1, model_id: "model", items_published: 1,
  items_planned: 2, items_failed: 1, visuals_rendered: 0, items_truncated: 1,
  summaries_scored: 0, extraction_suspect: 0, sources_present: 1,
  sources: [{ source_id: "source", published: 1, truncated: 1 }],
});

test("absent observations stay unknown as in the Python producer", () => {
  const band = composeConsoleBand(empty);
  expect(band.verdict).toEqual({ date: null, sentence: "No run has recorded a manifest yet, so there is nothing to report on.", health: "amber", runs: [], more_runs: 0 });
  expect(band.worst).toBeNull();
  expect(band.size).toEqual({ bytes: null, cap_fraction: null, left_mb: null, articles_to_cap: null, measured_days: 0, sentence: "No run has recorded a size yet, so there is nothing to hold against the 1 GB limit." });
  expect(band.routes.map(route => route.carries)).toEqual([
    "Nothing on this day recorded how long the model spent.",
    "No run on this day recorded a read speed, so there is no spread to compare.",
    "No article is on record for this day.",
    "Summary measurements and writing costs are on Summaries.",
    "No feed failed or rested over these 0 runs.",
    "Every published ledger the other routes draw from, open to a question of your own.",
  ]);
});

test("Python parity: failed run wins a tie and runway uses the median daily growth", () => {
  const band = composeConsoleBand({
    ...empty,
    manifests: [manifest("2026-01-01", "completed", 2, 0, 1000000), manifest("2026-01-02", "partial", 1, 1, 1100000)],
    metrics: [metrics],
    healthRows: [{ date: "2026-01-02", run_id: "2026-01-02-1", outcome: "failed", code: "context_exceeded", summarize_ms: "30000", prefill_ms: "1000", input_tokens: "100", cached_tokens: "0" }],
  });

  expect(band.verdict).toEqual({ date: "2026-01-02", sentence: "2026-01-02 ran 1 run and published 1 of 2 planned items. 1 item failed.", health: "red", runs: [{ health: "red", label: "Run 1 failed" }], more_runs: 0 });
  expect(band.worst).toEqual({ id: "pipelines", label: "Pipelines", href: "/console/", sentence: "1 run failed, so the items it planned are not in the day." });
  expect(band.size).toEqual({ bytes: 1100000, cap_fraction: 0.0010244548320770264, left_mb: 1022.9509582519531, articles_to_cap: 10726, measured_days: 1, sentence: "1.0 MB of the 1 GB limit - room for about 10,700 more articles." });
  expect(band.routes[0]?.carries).toBe("The model spent <1 m of this.");
  expect(band.routes[1]?.worst).toBe("1 item failed");
  expect(band.routes[1]?.carries).toBe("This day ran as one run, so there is nothing to compare it against.");
});

test("consumes validated native item-health measurements without converting them to CSV", () => {
  const row = ItemHealthRowSchema.parse({
    date: "2026-01-02", run_id: "2026-01-02-1", item_id: "ai-01",
    url_key: "a".repeat(64), canonical_url: "https://example.com/article",
    vertical: null, source_id: "source", stage: "publish", outcome: "ok",
    summarize_ms: 120000, prefill_ms: 1000, input_tokens: 100, cached_tokens: 0,
  });
  const band = composeConsoleBand({
    ...empty, manifests: [manifest("2026-01-02", "completed", 1, 0, 1000000)],
    metrics: [metrics], healthRows: [row],
  });
  expect(band.routes[0]?.carries).toBe("The model spent 2 m of this.");
  expect(band.routes[1]?.carries).toBe("This day ran as one run, so there is nothing to compare it against.");
});
