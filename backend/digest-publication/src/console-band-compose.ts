/** What does the operator band say about a bounded window of validated evidence? */
import { ConsoleBandSchema } from "../../../packages/common-contracts/src/schemas/console-band.schema";
import type { DayMetrics } from "../../../packages/common-contracts/src/schemas/day-metrics.schema";
import type { RunManifest } from "../../../packages/common-contracts/src/schemas/digest-run-manifest.schema";
import type { PipelineInputs } from "../../../packages/common-contracts/src/schemas/pipeline-inputs.schema";
import { roundToEven } from "./round-to-even";
import { consoleBandFixed } from "./console-band-format";
import { consoleBandFeedTrouble, type ConsoleBandFeed } from "./console-band-feed";
import { consoleBandMachineFacts, type ConsoleBandHostReading } from "./console-band-machine";
import { consoleBandCheckerMoved, consoleBandSettingsMoved } from "./console-band-movement";
import {
  type BandDay, type BandModel, type Candidate, type ConsoleBandSource, type HealthRow,
  health, judgementCandidates, machineCandidates, modelCandidates, modelFacts,
  number, pipelineCandidates, plural, voicesCandidates,
} from "./console-band-candidates";

export type ConsoleBandInputs = Readonly<{
  generatedAt: string;
  anchor: string;
  windowDays: number;
  first: string;
  manifests: readonly RunManifest[];
  metrics: readonly DayMetrics[];
  predecessorInputs: Readonly<Record<string, readonly PipelineInputs[]>>;
  checkerVersions: Readonly<Record<string, readonly string[]>>;
  feeds: readonly ConsoleBandFeed[];
  feedHistoryComplete: boolean;
  healthRows: readonly HealthRow[];
  hostReadings: readonly ConsoleBandHostReading[];
  sources: readonly ConsoleBandSource[];
  declineRates: Readonly<Record<string, number | null>>;
  successFloorPct: number;
  quarantineAfter: number;
  reliabilityFloor: number;
  minimumDecisions: number;
  declineRateFloor: number;
  declineRateCeiling: number;
  compactionLagDays: number;
  rowsUncompacted: number;
  coversThrough: string | null;
}>;

const CAP = 1024 * 1024 * 1024; // Pages' fixed publication limit, not a configurable threshold.
const SQUARES = 12; // The band is a strip rather than a chart.
const routes = [
  ["pipelines", "Pipelines", "/console/", "Did the runs work, and what each stage cost."],
  ["model", "Summaries", "/console/model/", "What the model wrote, how long it took, and what it got wrong."],
  ["machine", "Hardware", "/console/machine/", "The hardware the model ran on, and how much it varied between runs."],
  ["judgement", "Judgement", "/console/judgement/", "Which stories the day merged, and how close the merge line sits to pairs a person marked apart."],
  ["voices", "Voices", "/console/voices/", "Who supplied the day, and how far each feed is discounted."],
  ["data-explorer", "Data explorer", "/console/data-explorer/", "What the ledgers hold, and whatever you ask of them."],
] as const;
type Route = typeof routes[number][0];
const worst = (values: Candidate[]): Candidate | null => values.reduce<Candidate | null>((best, value) =>
  best === null || value.severity > best.severity ? value : best, null);
const mb = (n: number) => `${consoleBandFixed(n / 1048576, 1)} MB`;

function verdict(day: BandDay | null, floor: number) {
  if (!day) return { date: null, sentence: "No run has recorded a manifest yet, so there is nothing to report on.", health: "amber", runs: [], more_runs: 0 };
  const states = day.runs.map(run => health(run, floor));
  const state = states.includes("red") ? "red" : states.includes("amber") ? "amber" : "green";
  const sum = (key: "items_planned" | "items_succeeded" | "items_failed") => day.runs.reduce((total, run) => total + run[key], 0);
  const tail = state === "green" ? "Every run finished clean." : sum("items_failed") > 0
    ? `${plural(sum("items_failed"), "item", "items")} failed.` : "One or more runs is worth a look.";
  const words = { green: "ran clean", amber: "is worth a look", red: "failed" };
  return {
    date: day.date, sentence: `${day.date} ran ${plural(day.runs.length, "run", "runs")} and published ${sum("items_succeeded")} of ${sum("items_planned")} planned items. ${tail}`,
    health: state, runs: states.slice(0, SQUARES).map((value, index) => ({ health: value, label: `Run ${index + 1} ${words[value]}` })),
    more_runs: Math.max(0, states.length - SQUARES),
  };
}
function size(days: BandDay[]) {
  const newest = days.at(-1);
  if (!newest) return { bytes: null, cap_fraction: null, left_mb: null, articles_to_cap: null, measured_days: 0, sentence: "No run has recorded a size yet, so there is nothing to hold against the 1 GB limit." };
  const siteBytes = (day: BandDay) => day.runs.at(-1)!.site_bytes;
  const costs: number[] = [];
  for (let i = 1; i < days.length; i++) {
    const day = days[i]!;
    if (day.published_items > 0) costs.push((siteBytes(day) - siteBytes(days[i - 1]!)) / day.published_items);
  }
  costs.sort((a, b) => a - b);
  const middle = Math.floor(costs.length / 2);
  const median = costs.length === 0 ? null : costs.length % 2 ? costs[middle]! : (costs[middle - 1]! + costs[middle]!) / 2;
  const bytes = siteBytes(newest);
  const room = median !== null && median > 0 ? (CAP - bytes) / median : null;
  let sentence: string;
  if (room === null) sentence = `${mb(bytes)} of the 1 GB limit - no published day has grown it over an article yet, so there is no room figure.`;
  else {
    const scale = room <= 0 ? 1 : 10 ** Math.max(0, Math.floor(Math.log10(room)) - 2);
    const rounded = room <= 0 ? 0 : roundToEven(room / scale) * scale;
    sentence = `${mb(bytes)} of the 1 GB limit - room for about ${rounded.toLocaleString("en-US")} more articles.`;
  }
  return { bytes, cap_fraction: bytes / CAP, left_mb: (CAP - bytes) / 1048576, articles_to_cap: room === null ? null : Math.max(0, Math.trunc(room)), measured_days: costs.length, sentence };
}
function modelCarry(day: BandDay | null, rows: readonly HealthRow[]): string {
  const buckets = new Map<string, [number, number]>();
  for (const row of rows) {
    if (!day || (row.date || "") !== day.date) continue;
    const ms = number(row.prefill_ms), input = number(row.input_tokens);
    const cached = row.cached_tokens ? number(row.cached_tokens) : 0;
    if (ms === null || input === null || cached === null || ms <= 0 || input - cached <= 0) continue;
    const bucket = buckets.get(row.run_id || "") ?? [0, 0];
    bucket[0] += input - cached; bucket[1] += ms;
    buckets.set(row.run_id || "", bucket);
  }
  const rates = [...buckets.values()].map(([tokens, ms]) => tokens / (ms / 1000));
  if (!rates.length || Math.min(...rates) <= 0) return "No run on this day recorded a read speed, so there is no spread to compare.";
  if (rates.length < 2) return "This day ran as one run, so there is nothing to compare it against.";
  return `This day ran in ${rates.length} runs, ${consoleBandFixed(Math.max(...rates) / Math.min(...rates), 2)}x apart on read speed.`;
}
function modelClock(model: BandModel | null): string {
  const ms = model?.total_ms;
  if (ms === undefined || ms === null || ms <= 0) return "Nothing on this day recorded how long the model spent.";
  const minutes = roundToEven(ms / 60000);
  const clock = minutes === 0 ? "<1 m" : minutes < 60 ? `${minutes} m` : `${Math.floor(minutes / 60)} h ${minutes % 60} m`;
  return `The model spent ${clock} of this.`;
}

function before(day: string, count: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== day) throw new Error("Invalid window date");
  date.setUTCDate(date.getUTCDate() - count);
  return date.toISOString().slice(0, 10);
}

function checkWindows(input: ConsoleBandInputs): void {
  if (!Number.isSafeInteger(input.windowDays) || input.windowDays < 1) throw new Error("The console window must be a positive number of days");
  if (input.first !== before(input.anchor, input.windowDays - 1)) throw new Error("The first day must match the configured window");
  const earliest = before(input.first, input.windowDays);
  const manifestDays = new Set(input.manifests.map(manifest => manifest.date));
  if (manifestDays.size !== input.manifests.length || [...manifestDays].some(day => day < input.first || day > input.anchor)) throw new Error("Manifests must name distinct days in the window");
  if (input.manifests.length && !manifestDays.has(input.anchor)) throw new Error("The window must be anchored on the newest manifest");
  if (new Set(input.metrics.map(record => record.date)).size !== input.metrics.length || input.metrics.some(record => !manifestDays.has(record.date))) throw new Error("Day metrics must name distinct manifest days");
  if (new Set(input.feeds.map(row => row.date)).size > input.windowDays) throw new Error("Feed history exceeds the configured recorded-day window");
  if (input.hostReadings.some(row => row.host.date < before(input.anchor, input.windowDays) || row.host.date > input.anchor)) throw new Error("Host evidence falls outside the configured window");
  const predecessors = Object.entries(input.predecessorInputs).filter(([, values]) => values.length);
  if (predecessors.length > 1 || predecessors.some(([day]) => day < earliest || day >= input.first)) throw new Error("Inputs require at most one bounded predecessor day");
  const checkerDays = Object.entries(input.checkerVersions).filter(([, values]) => values.some(Boolean));
  if (checkerDays.some(([day]) => day < earliest || day > input.anchor) || checkerDays.filter(([day]) => day < input.first).length > 1) throw new Error("Checker evidence requires at most one bounded predecessor day");
}

export function composeConsoleBand(input: ConsoleBandInputs): ReturnType<typeof ConsoleBandSchema.parse> {
  checkWindows(input);
  const records = new Map(input.metrics.map(record => [record.date, record]));
  const days: BandDay[] = input.manifests.map(manifest => ({
    date: manifest.date, runs: manifest.runs, published_items: records.get(manifest.date)?.items_published ?? 0,
  })).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  const newest = days.at(-1) ?? null;
  const model = newest === null ? null : modelFacts(input.healthRows, records.get(newest.date)?.items_truncated ?? null);
  const feed = consoleBandFeedTrouble(input.feeds, input.quarantineAfter, input.feedHistoryComplete);
  const planned = Object.fromEntries((newest?.runs ?? []).filter(run => run.shards !== null).map(run => [run.run_id, run.shards!]));
  const candidates: Record<Route, Candidate | null> = {
    pipelines: worst(pipelineCandidates(newest, feed, input.successFloorPct, input.quarantineAfter)),
    model: worst(modelCandidates(model)),
    machine: worst(machineCandidates(consoleBandMachineFacts(input.hostReadings, planned), input.healthRows)),
    judgement: worst(judgementCandidates(input.declineRates, input.declineRateFloor, input.declineRateCeiling)),
    voices: worst(voicesCandidates(input.sources, input.reliabilityFloor, input.minimumDecisions)),
    "data-explorer": null,
  };
  const carries: Record<Route, string> = {
    pipelines: modelClock(model), model: modelCarry(newest, input.healthRows),
    machine: newest === null ? "No article is on record for this day." : `${plural(newest.published_items, "article", "articles")} on this day.`,
    judgement: "Summary measurements and writing costs are on Summaries.",
    voices: feed.rested ? `${plural(feed.rested, "feed", "feeds")} rested over these ${plural(feed.runs, "run", "runs")}.`
      : feed.failed ? `${plural(feed.failed, "feed", "feeds")} failed on the last ask.` : `No feed failed or rested over these ${plural(feed.runs, "run", "runs")}.`,
    "data-explorer": "Every published ledger the other routes draw from, open to a question of your own.",
  };
  const projected = routes.map(([id, label, href, description]) => ({
    id, label, href, description, worst: candidates[id]?.text ?? null,
    severity: candidates[id]?.severity ?? 0, carries: carries[id],
  }));
  const loudest = projected.reduce<typeof projected[number] | null>((best, route) =>
    route.worst !== null && (best === null || route.severity > best.severity) ? route : best, null);
  const inputs: Record<string, readonly PipelineInputs[]> = { ...input.predecessorInputs };
  for (const manifest of input.manifests) inputs[manifest.date] = manifest.runs.flatMap(run => run.inputs === null ? [] : [run.inputs]);
  return ConsoleBandSchema.parse({
    generated_at: input.generatedAt, verdict: verdict(newest, input.successFloorPct),
    worst: loudest === null ? null : { id: loudest.id, label: loudest.label, href: loudest.href, sentence: candidates[loudest.id]!.sentence },
    size: size(days), routes: projected, compaction_lag_days: input.compactionLagDays,
    rows_uncompacted: input.rowsUncompacted, covers_through: input.coversThrough,
    settings_moved: consoleBandSettingsMoved(inputs, input.first),
    checker_moved: consoleBandCheckerMoved(input.checkerVersions, input.first),
  });
}
