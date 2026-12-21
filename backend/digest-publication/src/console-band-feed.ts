/** What do the bounded feed observations prove about failures and rests? */
import { availabilityEvidence, definitelyAfter } from "../../../packages/common-contracts/src/observation-order";

export type ConsoleBandFeed = Readonly<{
  date: string; run_id: string; feed_id: string; checked_at: string;
  outcome: "ok" | "robots_denied" | "blocked" | "permanent" | "transient" | "skipped";
  items: number;
}>;
export type ConsoleBandFeedTrouble = { rested: number; failed: number; unread: number; runs: number };

function answered(row: ConsoleBandFeed): boolean { return row.outcome === "ok" && row.items > 0; }
function preserves(row: ConsoleBandFeed): boolean { return row.outcome === "skipped" || row.outcome === "robots_denied"; }
function failing(row: ConsoleBandFeed): boolean {
  return row.outcome === "ok" ? row.items === 0 : ["blocked", "permanent", "transient"].includes(row.outcome);
}

export function consoleBandFeedTrouble(
  rows: readonly ConsoleBandFeed[], quarantineAfter: number, complete: boolean,
): ConsoleBandFeedTrouble {
  const settled = new Map<string, ConsoleBandFeed>();
  for (const row of rows) {
    const key = JSON.stringify([row.run_id, row.feed_id]);
    const old = settled.get(key);
    if (!old || (answered(row) !== answered(old) ? answered(row) : definitelyAfter(row.checked_at, old.checked_at))) {
      settled.set(key, row);
    }
  }
  const ordered = [...settled.values()].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : a.run_id < b.run_id ? -1 : a.run_id > b.run_id ? 1 : 0);
  const byFeed = new Map<string, ConsoleBandFeed[]>();
  for (const row of ordered) {
    const group = byFeed.get(row.feed_id) ?? [];
    group.push(row);
    byFeed.set(row.feed_id, group);
  }
  let rested = 0, failed = 0, unread = 0;
  for (const group of byFeed.values()) {
    const asked = group.filter(row => !preserves(row));
    if (!asked.length) unread++;
    if (complete && availabilityEvidence(group, quarantineAfter).resting === true) rested++;
    else if (asked.some(failing)) failed++;
  }
  return { rested, failed, unread, runs: new Set(ordered.map(row => row.run_id)).size };
}
