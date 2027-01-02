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

const DAY_MS = 86_400_000;

/** Days since each held article joined, at the five points the age chart draws. */
export function summarizeCorpusAge(rows: Iterable<RollingCorpusRow> | null, at: string) {
  const now = Date.parse(at);
  const ages = rows === null ? [] : Array.from(rows, row => Math.max(0, now - Date.parse(row.admitted_at)) / DAY_MS)
    .sort((left, right) => left - right);
  const point = (share: number) => {
    if (ages.length === 0) return null;
    const position = (ages.length - 1) * share, low = Math.floor(position), high = Math.ceil(position);
    return Math.round((ages[low]! + (ages[high]! - ages[low]!) * (position - low)) * 10) / 10;
  };
  return { age_days_min: point(0), age_days_p25: point(0.25), age_days_median: point(0.5),
    age_days_p75: point(0.75), age_days_max: point(1) };
}

export function describeCorpusSnapshot(corpus: RollingCorpus | null, at: string, capacity?: number) {
  const rows = corpus === null ? null : [...corpus.parts.values()].flat();
  return {
    rows_before: rows?.length ?? null, rows_after: rows?.length ?? null,
    new_rows: rows === null ? null : 0, evicted_rows: rows === null ? null : 0,
    newest_captured_at: rows === null ? null : newestCapture(rows), stored_bytes: corpus?.storedBytes ?? null,
    capacity_rows: corpus === null ? null : capacity ?? null,
    rotation_month: null, monthly_refresh_percent: null, month_target_rows: null, month_replaced_after: null,
    ...summarizeCorpusAge(rows, at),
  };
}
