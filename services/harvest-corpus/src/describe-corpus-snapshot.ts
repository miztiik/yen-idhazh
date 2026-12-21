/** Which receipt readings are known from one verified corpus snapshot? */
import type { VerifiedCorpus } from "./read-corpus-snapshot";

export function corpusMonthTarget(capacity: number, percent: number): number {
  return Number(BigInt(capacity) * BigInt(percent) / 100n);
}

export function describeCorpusSnapshot(corpus: Pick<VerifiedCorpus, "snapshot" | "parts"> | null) {
  const snapshot = corpus?.snapshot;
  let newest: string | null = null;
  let newestTime = -Infinity;
  for (const part of corpus?.parts ?? []) {
    for (const row of part.rows) {
      const capture = Date.parse(row.captured_at);
      if (capture >= newestTime) {
        newest = row.captured_at;
        newestTime = capture;
      }
    }
  }
  return {
    rows_before: snapshot?.rows ?? null, rows_after: snapshot?.rows ?? null,
    new_rows: snapshot ? 0 : null, evicted_rows: snapshot ? 0 : null,
    newest_captured_at: newest,
    stored_bytes: snapshot?.parts.reduce((sum, part) => sum + part.bytes, 0) ?? null,
    rotation_month: snapshot?.rotation_month ?? null, capacity_rows: snapshot?.month_capacity_rows ?? null,
    monthly_refresh_percent: snapshot?.month_refresh_percent ?? null,
    month_target_rows: !snapshot || snapshot.month_capacity_rows === null || snapshot.month_refresh_percent === null
      ? null : corpusMonthTarget(snapshot.month_capacity_rows, snapshot.month_refresh_percent),
    month_replaced_after: snapshot?.rotation_month ? snapshot.evicted_keys_this_month.length : null,
  };
}
