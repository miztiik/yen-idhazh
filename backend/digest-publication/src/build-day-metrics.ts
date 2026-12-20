/** How is one published day's console record built from its settled ledger rows? */
import { z } from "zod";
import { DigestDaySchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { RunManifestSchema } from "../../../packages/common-contracts/src/schemas/digest-run-manifest.schema";
import { DayMetricsSchema, DAY_METRICS_VERSION } from "../../../packages/common-contracts/src/schemas/day-metrics.schema";
import {
  aggregateInstruments, aggregateStageTimings, aggregateThroughput, flag, measured,
  type MetricsRow,
} from "./aggregate-day-metrics";

type DigestDay = z.infer<typeof DigestDaySchema>;
type RunManifest = z.infer<typeof RunManifestSchema>;

function extraction(day: DigestDay, rows: readonly MetricsRow[]) {
  const published = new Set(day.items.map(item => item.item_id));
  const charted = new Set(day.items.filter(item =>
    item.visual?.kind === "chart" && item.visual.state === "rendered")
    .map(item => item.item_id));
  let items = 0;
  let held = 0;
  let elements = 0;
  let chartable = 0;
  let narrative = 0;
  let unclassified = 0;
  let chartablePublished = 0;
  let chartableCharted = 0;
  for (const row of rows) {
    if (row.span_integrity == null || typeof row.span_integrity === "string" && !row.span_integrity.trim()) continue;
    items++;
    if (!flag(row.span_integrity)) continue;
    held++;
    elements += Math.trunc(measured(row.elements_found) ?? 0);
    const label = row.element_class?.trim();
    if (label === "narrative") narrative++;
    if (label === "unclassified") unclassified++;
    if (label !== "chartable") continue;
    chartable++;
    if (!published.has(row.item_id ?? "")) continue;
    chartablePublished++;
    if (charted.has(row.item_id ?? "")) chartableCharted++;
  }
  if (items === 0) return null;
  return {
    items, span_integrity_pass: held, elements_found: elements, chartable, narrative,
    unclassified, chartable_published: chartablePublished, chartable_charted: chartableCharted,
  };
}

function scoredItems(day: DigestDay, rows: readonly MetricsRow[]) {
  const published = new Set(day.items.map(item => item.item_id));
  const runs = new Map(day.runs.map(run => [run.n, run.run_id]));
  const revisions = new Map(day.items.filter(item => item.updated_by_run !== null)
    .map(item => [item.item_id, runs.get(item.updated_by_run!)]));
  const scored = new Set<string>();
  const suspect = new Set<string>();
  for (const row of rows) {
    const item = row.item_id ?? "";
    if (!published.has(item)) continue;
    if (revisions.has(item) && (!revisions.get(item) || row.run_id !== revisions.get(item))) continue;
    scored.add(item);
    if (flag(row.extraction_suspect)) suspect.add(item);
  }
  return { scored: scored.size, suspect: suspect.size };
}

function sourceCounts(day: DigestDay) {
  const sources = new Map<string, { source_id: string; published: number; truncated: number }>();
  for (const item of day.items) {
    const entry = sources.get(item.source_id) ?? { source_id: item.source_id, published: 0, truncated: 0 };
    entry.published++;
    if (item.truncated) entry.truncated++;
    sources.set(item.source_id, entry);
  }
  return [...sources.values()].sort((a, b) => a.source_id < b.source_id ? -1 : a.source_id > b.source_id ? 1 : 0);
}

function modelId(manifest: RunManifest, rows: readonly MetricsRow[]): string {
  if (rows.length > 0) {
    const newest = rows.reduce((a, b) => (b.scored_at ?? "") > (a.scored_at ?? "") ? b : a);
    if (!newest.model_id) throw new Error("newest score row does not name its model");
    return newest.model_id;
  }
  const model = manifest.runs.at(-1)!.models.find(use => use.role === "summarize")?.model_ref.id;
  if (!model) throw new Error("no scored item or summarize model names the day's model");
  return model;
}

export function buildDayMetrics(input: {
  date: string;
  day: unknown;
  manifest: unknown;
  scoreRows: readonly MetricsRow[];
  healthRows: readonly MetricsRow[];
}) {
  const day = DigestDaySchema.parse(input.day);
  const manifest = RunManifestSchema.parse(input.manifest);
  if (input.date !== day.date || input.date !== manifest.date) {
    throw new Error("day metrics inputs do not name the same date");
  }
  const sources = sourceCounts(day);
  const scored = scoredItems(day, input.scoreRows);
  const addresses = !day.verticals?.length || day.verticals.some(desk => desk.considered === null)
    ? null : day.verticals.reduce((sum, desk) => sum + (desk.considered ?? 0), 0);
  return DayMetricsSchema.parse({
    version: DAY_METRICS_VERSION,
    date: input.date,
    revision: manifest.runs.at(-1)!.n,
    runs: manifest.runs.length,
    model_id: modelId(manifest, input.scoreRows),
    items_published: day.items.length,
    items_planned: manifest.runs.reduce((sum, run) => sum + run.items_planned, 0),
    items_failed: manifest.runs.reduce((sum, run) => sum + run.items_failed, 0),
    visuals_rendered: day.items.filter(item => item.visual?.state === "rendered").length,
    items_truncated: day.items.filter(item => item.truncated).length,
    summaries_scored: scored.scored,
    extraction_suspect: scored.suspect,
    sources_present: sources.length,
    addresses_considered: addresses,
    throughput: aggregateThroughput(input.healthRows),
    stage_timing: aggregateStageTimings(input.healthRows),
    instruments: aggregateInstruments(input.scoreRows),
    sources,
    extraction: extraction(day, input.healthRows),
  });
}
