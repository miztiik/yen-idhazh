/** Which newest recorded feed days do the named compact indexes and raw days represent? */
import type { CompactIndex } from "../../../packages/common-contracts/src/schemas/ledger-index.schema";

type Interval = { first: string; last: string };
const dayMs = 86_400_000;

function instant(day: string): number {
  const value = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(value) || new Date(value).toISOString().slice(0, 10) !== day || day.startsWith("0000")) {
    throw new Error("Feed-health evidence names an invalid UTC date");
  }
  return value;
}

function interval(period: CompactIndex["period"], covers: string): Interval {
  if (period === "daily") {
    instant(covers);
    return { first: covers, last: covers };
  }
  const first = period === "yearly" ? `${covers}-01-01` : `${covers}-01`;
  const start = new Date(instant(first));
  if (period === "yearly") start.setUTCFullYear(start.getUTCFullYear() + 1);
  else start.setUTCMonth(start.getUTCMonth() + 1);
  start.setUTCDate(start.getUTCDate() - 1);
  return { first, last: start.toISOString().slice(0, 10) };
}

export function selectConsoleBandFeedDays(
  indexes: readonly CompactIndex[], rawDays: readonly string[], windowDays: number,
): string[] {
  if (!Number.isSafeInteger(windowDays) || windowDays < 1) throw new Error("Feed-health window must be positive");
  const intervals = indexes.flatMap(index => index.entries.filter(entry => entry.rows > 0)
    .map(entry => interval(index.period, entry.covers)));
  intervals.push(...rawDays.map(day => interval("daily", day)));
  intervals.sort((a, b) => a.last < b.last ? 1 : a.last > b.last ? -1 : 0);
  const kept = new Set<string>();
  for (const range of intervals) {
    const earliest = () => [...kept].sort()[0];
    if (kept.size >= windowDays && range.last < earliest()!) break;
    for (let at = instant(range.last), first = instant(range.first); at >= first; at -= dayMs) {
      const day = new Date(at).toISOString().slice(0, 10);
      if (kept.size >= windowDays && day < earliest()!) break;
      kept.add(day);
      if (kept.size > windowDays) kept.delete(earliest()!);
    }
  }
  return [...kept].sort();
}
