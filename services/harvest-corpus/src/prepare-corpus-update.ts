/** Fill vacancies, then replace only the oldest surviving members of this month's opening window. */
import { CORPUS_VERSION, CorpusFault, CorpusSnapshotSchema } from "./declare-corpus-contracts";
import type { CorpusRow, CorpusSnapshot } from "./declare-corpus-contracts";
import { corpusMonthTarget } from "./describe-corpus-snapshot";
import type { CorpusSettings } from "./load-corpus-settings";
import { hashBytes } from "./read-corpus-snapshot";
import type { VerifiedCorpus, VerifiedPart } from "./read-corpus-snapshot";
import { selectCorpusArticles } from "./select-corpus-articles";
import type { CorpusCandidate } from "./select-corpus-articles";

export type CorpusPreparation = {
  status: "prepared" | "unchanged" | "no_eligible_articles" | "monthly_limit_reached" | "no_older_articles";
  snapshot: CorpusSnapshot;
  parts: VerifiedPart[];
  writeParts: VerifiedPart[];
  deleteParts: string[];
  newRows: number;
  evictedRows: number;
};

export function encodePart(rows: CorpusRow[]): VerifiedPart {
  const bytes = new TextEncoder().encode(rows.map(row => `${JSON.stringify(row)}\n`).join(""));
  return { sha256: hashBytes(bytes), rows, bytes };
}

function appendParts(rows: CorpusRow[], maxBytes: number): VerifiedPart[] {
  const parts: VerifiedPart[] = [];
  let group: CorpusRow[] = [];
  let size = 0;
  for (const row of rows) {
    const bytes = Buffer.byteLength(`${JSON.stringify(row)}\n`, "utf8");
    if (bytes > maxBytes) throw new CorpusFault("snapshot_limit");
    if (size + bytes > maxBytes) {
      parts.push(encodePart(group));
      group = [];
      size = 0;
    }
    group.push(row);
    size += bytes;
  }
  if (group.length > 0) parts.push(encodePart(group));
  return parts;
}

export function prepareCorpusUpdate(input: {
  baseline: VerifiedCorpus; candidates: CorpusCandidate[]; publishersByFeed: ReadonlyMap<string, string | null>;
  settings: CorpusSettings; month: string; signal: AbortSignal;
}): CorpusPreparation {
  const { baseline, candidates, publishersByFeed, settings, month, signal } = input;
  const before = baseline.snapshot;
  if (settings.capacity_rows < before.rows) throw new CorpusFault("snapshot_limit");
  const sameMonth = before.rotation_month === month;
  if (before.rotation_month !== null && before.rotation_month > month) throw new CorpusFault("invalid_snapshot");
  const opening = sameMonth ? before.opening_rows_remaining : before.rows;
  const evicted = sameMonth ? before.evicted_keys_this_month : [];
  const capacity = sameMonth ? before.month_capacity_rows! : settings.capacity_rows;
  const refresh = sameMonth ? before.month_refresh_percent! : settings.monthly_refresh_percent;
  const allowance = Math.max(0, corpusMonthTarget(capacity, refresh) - evicted.length);
  const held = new Set([...baseline.parts.flatMap(part => part.rows.map(row => row.url_key)), ...evicted]);
  const eligible = candidates.filter(({ row }) => {
    signal.throwIfAborted();
    return !held.has(row.url_key);
  });
  const vacancies = settings.capacity_rows - before.rows;
  const limit = vacancies + Math.min(opening, allowance);
  const additions = limit === 0 ? [] : selectCorpusArticles({
    candidates: eligible, publishersByFeed, policy: settings.selection, limit,
  });
  if (additions.length === 0) {
    const status = candidates.length === 0 ? "no_eligible_articles"
      : eligible.length === 0 || limit > 0 ? "unchanged"
      : allowance === 0 ? "monthly_limit_reached" : "no_older_articles";
    return { status, snapshot: before, parts: baseline.parts, writeParts: [], deleteParts: [], newRows: 0, evictedRows: 0 };
  }
  const evictions = Math.max(0, additions.length - vacancies);
  const evictedKeys: string[] = [];
  const kept: VerifiedPart[] = [];
  let remaining = evictions;
  for (const part of baseline.parts) {
    signal.throwIfAborted();
    const removed = Math.min(remaining, part.rows.length);
    evictedKeys.push(...part.rows.slice(0, removed).map(row => row.url_key));
    remaining -= removed;
    if (removed === 0) kept.push(part);
    else if (removed < part.rows.length) kept.push(encodePart(part.rows.slice(removed)));
  }
  const parts = [...kept, ...appendParts(additions, settings.max_part_bytes)];
  const snapshot = CorpusSnapshotSchema.parse({
    version: CORPUS_VERSION,
    rows: before.rows + additions.length - evictions,
    parts: parts.map(part => ({ sha256: part.sha256, rows: part.rows.length, bytes: part.bytes.byteLength })),
    rotation_month: month,
    month_capacity_rows: capacity,
    month_refresh_percent: refresh,
    opening_rows_remaining: opening - evictions,
    evicted_keys_this_month: [...evicted, ...evictedKeys],
  });
  const size = Buffer.byteLength(JSON.stringify(snapshot), "utf8") + parts.reduce((sum, part) => sum + part.bytes.byteLength, 0);
  if (size > settings.max_snapshot_bytes) throw new CorpusFault("snapshot_limit");
  const oldHashes = new Set(baseline.parts.map(part => part.sha256));
  const newHashes = new Set(parts.map(part => part.sha256));
  return {
    status: "prepared", snapshot, parts, writeParts: parts.filter(part => !oldHashes.has(part.sha256)),
    deleteParts: [...oldHashes].filter(hash => !newHashes.has(hash)), newRows: additions.length, evictedRows: evictions,
  };
}
