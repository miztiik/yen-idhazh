/** Which observed problems compete for the console band's worst sentence? */
import type { RunRecord } from "../../../packages/common-contracts/src/schemas/digest-run-manifest.schema";
import type { ConsoleBandFeedTrouble } from "./console-band-feed";
import type { ConsoleBandMachineFacts } from "./console-band-machine";
import { consoleBandFixed } from "./console-band-format";

export type Candidate = { text: string; sentence: string; severity: number };
type Cell = string | number | null;
export type HealthRow = Readonly<{
  date?: string | null; run_id?: string | null; outcome?: string | null; code?: string | null;
  summarize_ms?: Cell; prefill_ms?: Cell; input_tokens?: Cell; cached_tokens?: Cell;
  os_swap_free_bytes?: Cell; os_swap_total_bytes?: Cell;
}>;
export type ConsoleBandSource = Readonly<{
  retired: boolean; reliability_articles: number; reliability: number;
  publications: number; source_failures: number;
}>;
export type BandDay = { date: string; runs: readonly RunRecord[]; published_items: number };
export type BandModel = { failed: number | null; refused_for_length: number | null; read_in_part: number | null; total_ms: number | null };
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export function number(cell: Cell | undefined): number | null {
  if (typeof cell === "number") return Number.isFinite(cell) ? cell : null;
  if (cell === undefined || cell === null || !cell.trim()) return null;
  const ascii = Array.from(cell.trim(), char => {
    if (!/^\p{Decimal_Number}$/u.test(char)) return char;
    const point = char.codePointAt(0)!;
    let start = point;
    while (start > 0 && /^\p{Decimal_Number}$/u.test(String.fromCodePoint(start - 1))) start--;
    return String((point - start) % 10);
  }).join("");
  const digits = "[0-9](?:_?[0-9])*";
  if (!new RegExp(`^[+-]?(?:${digits}(?:\\.(?:${digits})?)?|\\.${digits})(?:e[+-]?${digits})?$`, "i").test(ascii)) return null;
  const parsed = Number(ascii.replaceAll("_", ""));
  return Number.isFinite(parsed) ? parsed : null;
}
export function health(run: RunRecord, floor: number): "green" | "amber" | "red" {
  if (run.status === "failed") return "red";
  const attempted = run.items_succeeded + run.items_failed;
  if (!attempted) return "amber";
  if (run.items_succeeded / attempted * 100 < floor) return "red";
  return run.items_failed > 0 || run.status !== "completed" || run.source_list_stale ? "amber" : "green";
}
export function modelFacts(rows: readonly HealthRow[], truncated: number | null): BandModel {
  const times = rows.map(row => number(row.summarize_ms)).filter((n): n is number => n !== null && n > 0);
  return {
    failed: rows.length ? rows.filter(row => row.outcome === "failed").length : null,
    refused_for_length: rows.length ? rows.filter(row => row.code === "context_exceeded").length : null,
    read_in_part: truncated, total_ms: times.length ? Math.trunc(times.reduce((a, b) => a + b, 0)) : null,
  };
}
export function pipelineCandidates(day: BandDay | null, feeds: ConsoleBandFeedTrouble, floor: number, quarantine: number): Candidate[] {
  const found: Candidate[] = [];
  if (day !== null) {
    const verdicts = day.runs.map(run => health(run, floor));
    const red = verdicts.filter(value => value === "red").length;
    const amber = verdicts.filter(value => value === "amber").length;
    if (red) found.push({ text: `${plural(red, "run", "runs")} failed`, sentence: `${plural(red, "run", "runs")} failed, so the items ${red === 1 ? "it" : "they"} planned are not in the day.`, severity: 3 });
    if (amber) found.push({ text: `${plural(amber, "run", "runs")} worth a look`, sentence: `${plural(amber, "run", "runs")} finished but not cleanly, so the day may hold fewer items than it planned.`, severity: 2 });
  }
  if (feeds.rested) {
    const n = feeds.rested;
    const carry = n === 1 ? "1 feed is resting, so nothing it carries reaches the digest." : `${n} feeds are resting, so nothing they carry reaches the digest.`;
    found.push({ text: `${plural(n, "feed", "feeds")} resting`, sentence: `${carry} Each is asked again after ${quarantine} runs.`, severity: 3 });
  }
  if (feeds.failed) {
    const n = feeds.failed;
    found.push({ text: `${plural(n, "feed", "feeds")} failing`, sentence: `${plural(n, "feed", "feeds")} failed on the last ask, so the digest is short of what ${n === 1 ? "it carries" : "they carry"} until ${n === 1 ? "it answers" : "they answer"} again.`, severity: 2 });
  }
  if (feeds.unread) {
    const n = feeds.unread;
    found.push({ text: `${plural(n, "feed", "feeds")} unread`, sentence: `${plural(n, "feed", "feeds")} ${n === 1 ? "was" : "were"} not read in the last ${plural(feeds.runs, "run", "runs")} - a rest or the site's own rules held ${n === 1 ? "it" : "them"} back on every one - so the digest carried nothing from ${n === 1 ? "it" : "them"}.`, severity: 1 });
  }
  return found;
}
export function modelCandidates(day: BandModel | null): Candidate[] {
  if (day === null) return [];
  const found: Candidate[] = [];
  const failed = day.failed ?? 0, refused = day.refused_for_length ?? 0, truncated = day.read_in_part ?? 0;
  if (failed) found.push({ text: `${plural(failed, "item", "items")} failed`, sentence: `${plural(failed, "item", "items")} failed, so ${failed === 1 ? "it is" : "they are"} not in the day the digest published.`, severity: 3 });
  if (refused) found.push({ text: `${plural(refused, "item", "items")} too long to send`, sentence: `${plural(refused, "item", "items")} ${refused === 1 ? "was" : "were"} too long to send, so the model did not see ${refused === 1 ? "it" : "them"} and the truncation cap is past what fits.`, severity: 2 });
  if (truncated) found.push({ text: `${plural(truncated, "article", "articles")} read only in part`, sentence: `${plural(truncated, "article", "articles")} ${truncated === 1 ? "was" : "were"} read only in part, so the summary was written from less than the whole piece.`, severity: 1 });
  return found;
}
export function machineCandidates(facts: ConsoleBandMachineFacts, rows: readonly HealthRow[]): Candidate[] {
  const found: Candidate[] = [];
  if (facts.refused) { const n = facts.refused; found.push({ text: `${plural(n, "run", "runs")} cannot be read`, sentence: `${plural(n, "run", "runs")} cannot be read, so no figure on the Hardware route counts ${n === 1 ? "it" : "them"}.`, severity: 2 }); }
  const silent = facts.shards - facts.reported;
  if (facts.shards > 0 && silent > 0) found.push({ text: `${plural(silent, "shard", "shards")} reported nothing`, sentence: `${plural(silent, "shard", "shards")} of the newest run reported nothing, so the run's totals are short by whatever ${silent === 1 ? "it" : "they"} did.`, severity: 2 });
  if (facts.read_spread !== null) {
    const ratio = consoleBandFixed(facts.read_spread, 2), n = facts.read_shards;
    found.push({ text: `${plural(n, "shard", "shards")} read ${ratio}x apart`, sentence: `The newest run's shards read ${ratio}x apart, over the ${plural(n, "shard", "shards")} of it that reported a read rate, so a rate taken over the whole run hides how slow the slowest of them was.`, severity: 1 });
  }
  let tightest: [number, number] | null = null;
  for (const row of rows) {
    const free = number(row.os_swap_free_bytes), total = number(row.os_swap_total_bytes);
    if (free !== null && total !== null && (tightest === null || free < tightest[0])) tightest = [free, total];
  }
  if (tightest !== null) {
    const [free, total] = tightest.map(Math.trunc) as [number, number];
    if (total > 0 && free < total) {
      const a = `${consoleBandFixed(free / 1048576, 1)} MB`, b = `${consoleBandFixed(total / 1048576, 1)} MB`;
      found.push({ text: `free swap fell to ${a}`, sentence: `Free swap fell to ${a} of the machine's ${b} while the model was working, so every rate on this day is a machine short of memory rather than a machine at speed.`, severity: 2 });
    }
  }
  return found;
}
export function judgementCandidates(rates: Readonly<Record<string, number | null>>, floor: number, ceiling: number): Candidate[] {
  const found: Candidate[] = [];
  for (const kind of Object.keys(rates).sort()) {
    const rate = rates[kind];
    if (rate === null || rate === undefined) continue;
    if (rate <= floor) found.push({ text: `${kind} declines nothing`, sentence: `The ${kind} gate declined none of what it was shown, so it is stamping every article and no other figure on this route counts.`, severity: 3 });
    else if (rate >= ceiling) found.push({ text: `${kind} declines everything`, sentence: `The ${kind} gate declined all of what it was shown, so nothing reached a verdict and no other figure on this route counts.`, severity: 3 });
  }
  return found;
}
export function voicesCandidates(sources: readonly ConsoleBandSource[], floor: number, minimum: number): Candidate[] {
  const live = sources.filter(source => !source.retired);
  const discounted = live.filter(source => source.reliability_articles && source.reliability <= floor).length;
  const thin = live.filter(source => source.publications + source.source_failures < minimum).length;
  const found: Candidate[] = [];
  if (discounted) found.push({ text: `${plural(discounted, "feed", "feeds")} discounted to the floor`, sentence: `${plural(discounted, "feed", "feeds")} scored at the ${consoleBandFixed(floor * 100, 0)}% floor, so the ranker discounts everything ${discounted === 1 ? "it carries" : "they carry"} as far as it can.`, severity: 2 });
  if (thin) found.push({ text: `${thin} of ${live.length} sources too thin to judge`, sentence: `${thin} of ${live.length} live sources decided fewer than ${minimum} addresses, so every quality figure about ${thin === 1 ? "it" : "them"} prints a dash rather than a rate.`, severity: 1 });
  return found;
}
