/** Which receipt readings are known from one schema-checked corpus? */
import type { RollingCorpusRow } from "./declare-rolling-corpus";
import type { RollingCorpus } from "./read-rolling-corpus";

export function newestCapture(rows: Iterable<RollingCorpusRow>): string | null {
  let newest: string | null = null;
  let newestTime = -Infinity;
  for (const { captured_at: capture } of rows) {
    if (capture === null) continue;
    const time = Date.parse(capture);
    if (time > newestTime) { newest = capture; newestTime = time; }
  }
  return newest;
}

export function describeCorpusSnapshot(corpus: RollingCorpus | null, capacity?: number) {
  const rows = corpus === null ? null : [...corpus.parts.values()].flat();
  return {
    rows_before: rows?.length ?? null, rows_after: rows?.length ?? null,
    new_rows: rows === null ? null : 0, evicted_rows: rows === null ? null : 0,
    newest_captured_at: rows === null ? null : newestCapture(rows), stored_bytes: corpus?.storedBytes ?? null,
    capacity_rows: corpus === null ? null : capacity ?? null,
    rotation_month: null, monthly_refresh_percent: null, month_target_rows: null, month_replaced_after: null,
  };
}
