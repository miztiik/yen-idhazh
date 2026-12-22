import { expect, test } from "bun:test";
import { DigestDaySchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { RunRecordSchema } from "../../../packages/common-contracts/src/schemas/digest-run-manifest.schema";
import { buildDigestRunManifest } from "../src/build-digest-run-manifest";
import { AT, DATE, selectedArticle, workerPayloads } from "./read-worker-fixtures";

test("reconciles run ordinals and attributes measurements to the run that published them", async () => {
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
  const input: Parameters<typeof buildDigestRunManifest>[0] = {
    assembly: {
      date: DATE, runId: `${DATE}-1`, itemsPlanned: 2, itemsPublished: 1, itemsSucceeded: 1,
      itemsFailed: 0, itemsSkipped: 1, day, dayJson: null, fragment: null,
      fragmentJson: null, chartWrites: [], changed: true,
    },
    previous: { date: DATE, runs: [previous] },
    record,
    decisions: [],
  };
  const result = buildDigestRunManifest(input);
  expect(result.runs).toMatchObject([
    { run_id: `${DATE}-2`, n: 2, items_succeeded: 1 },
    {
      run_id: `${DATE}-1`, n: 1, items_planned: 2, items_succeeded: 1,
      items_failed: 0, items_skipped: 1, items_routed: 0, route_ms: null,
      chart_evidence: { displayed_values: 0, derived_value_rate: null },
    },
  ]);
  const fixture = (name: string) => Bun.file(new URL(
    `../../../tests/fixtures/contracts/visual-decision/${name}.json`, import.meta.url,
  )).json();
  const routed = buildDigestRunManifest({
    ...input,
    decisions: [
      { ...await fixture("chart-rendered"), decision_ms: 41 },
      await fixture("none-the-gate-refused"),
    ],
  });
  expect(routed.runs.at(-1)).toMatchObject({
    items_routed: 2, items_prefiltered: 1, route_ms: 41,
  });

  const visuals = [first, second].map((article, index) => {
    const bytes = workerPayloads(article, { chart: true }).find(member => member.name.endsWith(".visual.json"))!.bytes;
    const displayed = index === 0 ? 4 : 3;
    return {
      ...JSON.parse(new TextDecoder().decode(bytes)),
      chart_evidence: {
        displayed_values: displayed, derived_values: index, trusted_values: displayed,
        derived_value_rate: index / displayed, trusted_data_ratio: 1,
      },
    };
  });
  const withCharts = DigestDaySchema.parse({
    ...day,
    items: day.items.map((row, index) => ({
      ...row, updated_at: index === 0 ? AT : null, updated_by_run: index === 0 ? 2 : null,
      visual: { kind: "chart", state: "rendered", data_path: visuals[index]!.data_path },
    })),
  });
  const assemblyWithCharts = { ...input.assembly, day: withCharts, runId: `${DATE}-2` };
  expect(buildDigestRunManifest({ ...input, assembly: assemblyWithCharts, decisions: visuals })
    .runs[0]?.chart_evidence).toEqual({
    displayed_values: 7, derived_values: 1, trusted_values: 7,
    derived_value_rate: 1 / 7, trusted_data_ratio: 1,
  });
  expect(buildDigestRunManifest({ ...input, assembly: assemblyWithCharts, decisions: visuals.slice(0, 1) })
    .runs[0]?.chart_evidence).toBeNull();
  const folded = DigestDaySchema.parse({
    ...withCharts,
    items: [{ ...withCharts.items[0], same_story_as: second.item_id, also_covered_by: 1 }, withCharts.items[1]],
  });
  expect(buildDigestRunManifest({
    ...input, assembly: { ...assemblyWithCharts, day: folded }, decisions: visuals,
  }).runs[0]?.chart_evidence).toEqual(visuals[1]!.chart_evidence);
});
