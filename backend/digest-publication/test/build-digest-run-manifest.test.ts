import { expect, test } from "bun:test";
import { DigestDaySchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { RunRecordSchema } from "../../../packages/common-contracts/src/schemas/digest-run-manifest.schema";
import { buildDigestRunManifest } from "../src/build-digest-run-manifest";
import { AT, DATE, selectedArticle } from "./read-worker-fixtures";

test("reconciles prior run ordinals and records duplicate admissions separately", () => {
  const first = selectedArticle(1);
  const second = selectedArticle(2);
  const item = (selected: typeof first, ordinal: number) => ({
    item_id: selected.item_id, section_id: "world", tags: [], title: "Headline",
    source_url: selected.canonical_url, source_id: selected.feed_id, source_name: "News",
    summary: "A concise report.", band: "medium", introduced_by_run: ordinal,
  });
  const day = DigestDaySchema.parse({
    date: DATE, generated_at: AT, partial: false, items_planned: 2, items_failed: 0,
    runs: [
      { n: 1, at: AT, run_id: `${DATE}-1`, completed_at: AT, items_added: 1 },
      { n: 2, at: AT, run_id: `${DATE}-2`, completed_at: AT, items_added: 1 },
    ],
    items: [item(first, 1), item(second, 2)],
  });
  const previous = RunRecordSchema.parse({
    run_id: `${DATE}-2`, n: 1, started_at: AT, completed_at: AT, status: "completed",
    commit_sha: "a".repeat(40), runner: "test", items_planned: 1, items_succeeded: 1,
    items_failed: 0, site_bytes: 0, site_files: 0,
  });
  const {
    run_id: _id, n: _n, status: _status, items_planned: _planned,
    items_succeeded: _succeeded, items_failed: _failed, items_skipped: _skipped,
    items_routed: _routed, items_prefiltered: _prefiltered, route_ms: _route,
    charts_drafted: _drafted, chart_evidence: _evidence, ...record
  } = previous;
  const result = buildDigestRunManifest({
    assembly: {
      date: DATE, runId: `${DATE}-1`, itemsPlanned: 2, itemsPublished: 1, itemsSucceeded: 1,
      itemsFailed: 0, itemsSkipped: 1, day, dayJson: null, fragment: null,
      fragmentJson: null, chartWrites: [], changed: true,
    },
    previous: { date: DATE, runs: [previous] },
    record,
    decisions: [],
  });
  expect(result.runs).toMatchObject([
    { run_id: `${DATE}-2`, n: 2, items_succeeded: 1 },
    {
      run_id: `${DATE}-1`, n: 1, items_planned: 2, items_succeeded: 1,
      items_failed: 0, items_skipped: 1,
      chart_evidence: { displayed_values: 0, derived_value_rate: null },
    },
  ]);
});
