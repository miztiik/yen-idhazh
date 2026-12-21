import { expect, test } from "bun:test";
import { buildDayMetrics } from "../src/build-day-metrics";
import { AT, DATE, selectedArticle } from "./read-worker-fixtures";

test("projects corrected published items and settled measurements into one day", () => {
  const first = selectedArticle(1);
  const second = selectedArticle(2);
  const item = (selected: typeof first) => ({
    item_id: selected.item_id, section_id: "world", tags: [], title: "Headline",
    source_url: selected.canonical_url, source_id: selected.feed_id, source_name: "News",
    summary: "A concise report.", band: "medium", introduced_by_run: 1,
  });
  const day = {
    date: DATE, generated_at: AT, partial: false, items_planned: 2, items_failed: 0,
    runs: [
      { n: 1, at: AT, run_id: `${DATE}-1`, completed_at: AT, items_added: 2 },
      { n: 2, at: AT, run_id: `${DATE}-2`, completed_at: AT, items_added: 0 },
    ],
    items: [
      { ...item(first), updated_at: AT, updated_by_run: 2, truncated: true },
      item(second),
    ],
  };
  const run = (n: number) => ({
    run_id: `${DATE}-${n}`, n, started_at: AT, completed_at: AT, status: "completed",
    commit_sha: "a".repeat(40), runner: "test", items_planned: 2, items_succeeded: n === 1 ? 2 : 0,
    items_failed: 0, items_skipped: n === 1 ? 0 : 2, site_bytes: 0, site_files: 0,
  });
  const metrics = buildDayMetrics({
    date: DATE,
    day,
    manifest: { date: DATE, runs: [run(1), run(2)] },
    scoreRows: [
      { item_id: first.item_id, run_id: `${DATE}-1`, model_id: "model", scored_at: AT, hhem: "0.5", extraction_suspect: "true" },
      { item_id: first.item_id, run_id: `${DATE}-2`, model_id: "model", scored_at: AT, hhem: "0.9", extraction_suspect: "false" },
    ],
    healthRows: [
      { item_id: first.item_id, span_integrity: "true", elements_found: "4", element_class: "chartable", fetch_ms: "10" },
      { item_id: second.item_id, span_integrity: "false", fetch_ms: "20" },
    ],
  });
  expect(metrics).toMatchObject({
    date: DATE, revision: 2, runs: 2, items_published: 2, items_planned: 4, items_failed: 0,
    items_truncated: 1, summaries_scored: 1, extraction_suspect: 0, sources_present: 1,
    sources: [{ source_id: first.feed_id, published: 2, truncated: 1 }],
    extraction: { items: 2, span_integrity_pass: 1, elements_found: 4, chartable: 1, chartable_published: 1, chartable_charted: 0 },
    stage_timing: [{ stage: "fetch", timed: 2, sum_ms: 30, p50_ms: 15, p90_ms: 19, max_ms: 20 }],
    instruments: [{ column: "hhem", stat: { count: 2, total: 1.4, p25: 0.5, p50: 0.9, p75: 0.9 } }],
  });
});
