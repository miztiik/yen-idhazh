/** How are one day's settled ledger measurements reduced for the console? */
import { roundToEven } from "./round-to-even";

type NumericCell = number | string | null;
type FlagCell = boolean | string | null;
export interface MetricsRow {
  readonly item_id?: string | null;
  readonly run_id?: string | null;
  readonly model_id?: string | null;
  readonly scored_at?: string | null;
  readonly extraction_suspect?: FlagCell;
  readonly span_integrity?: FlagCell;
  readonly element_class?: string | null;
  readonly elements_found?: NumericCell;
  readonly prefill_ms?: NumericCell;
  readonly decode_ms?: NumericCell;
  readonly input_tokens?: NumericCell;
  readonly output_tokens?: NumericCell;
  readonly cached_tokens?: NumericCell;
  readonly fetch_ms?: NumericCell;
  readonly extract_ms?: NumericCell;
  readonly summarize_ms?: NumericCell;
  readonly coherence?: NumericCell;
  readonly compression?: NumericCell;
  readonly hhem?: NumericCell;
  readonly hhem_delta?: NumericCell;
  readonly hhem_full?: NumericCell;
  readonly score_ms?: NumericCell;
  readonly source_words?: NumericCell;
  readonly source_words_before_cap?: NumericCell;
  readonly summary_words?: NumericCell;
}

const INSTRUMENT_COLUMNS = [
  "coherence", "compression", "hhem", "hhem_delta", "hhem_full", "score_ms",
  "source_words", "source_words_before_cap", "summary_words",
] as const;
const TIMING_COLUMNS = [
  ["fetch", "fetch_ms"], ["extract", "extract_ms"], ["summarize", "summarize_ms"],
] as const;

export function measured(cell: NumericCell | undefined): number | null {
  if (cell === undefined || cell === null || typeof cell === "string" && cell.trim() === "") return null;
  const value = Number(cell);
  return Number.isFinite(value) ? value : null;
}

export function flag(cell: FlagCell | undefined): boolean {
  return typeof cell === "boolean" ? cell : cell?.trim().toLowerCase() === "true";
}

function sortedValues(rows: readonly MetricsRow[], column: typeof INSTRUMENT_COLUMNS[number] | typeof TIMING_COLUMNS[number][1]): number[] {
  return rows.map(row => measured(row[column]))
    .filter((value): value is number => value !== null).sort((a, b) => a - b);
}

function interpolated(values: readonly number[], fraction: number): number {
  const position = (values.length - 1) * fraction;
  const low = Math.floor(position);
  const high = Math.ceil(position);
  return values[low]! + (values[high]! - values[low]!) * (position - low);
}

function nearestRank(values: readonly number[], fraction: number): number {
  return values[Math.min(values.length - 1, Math.floor(fraction * values.length))]!;
}

export function aggregateStageTimings(rows: readonly MetricsRow[]) {
  return TIMING_COLUMNS.flatMap(([stage, column]) => {
    const values = sortedValues(rows, column);
    if (values.length === 0) return [];
    return [{
      stage, timed: values.length,
      sum_ms: roundToEven(values.reduce((sum, value) => sum + value, 0)),
      p50_ms: roundToEven(interpolated(values, 0.5)),
      p90_ms: roundToEven(interpolated(values, 0.9)),
      max_ms: roundToEven(values.at(-1)!),
    }];
  });
}

export function aggregateInstruments(rows: readonly MetricsRow[]) {
  return INSTRUMENT_COLUMNS.flatMap(column => {
    const values = sortedValues(rows, column);
    if (values.length === 0) return [];
    return [{
      column,
      stat: {
        count: values.length, total: values.reduce((sum, value) => sum + value, 0),
        p25: nearestRank(values, 0.25), p50: nearestRank(values, 0.5),
        p75: nearestRank(values, 0.75), minimum: values[0]!, maximum: values.at(-1)!,
      },
    }];
  });
}

export function aggregateThroughput(rows: readonly MetricsRow[]) {
  let reads = 0;
  let writes = 0;
  let prefill = 0;
  let decode = 0;
  let input = 0;
  let output = 0;
  let cached = 0;
  for (const row of rows) {
    const prefillMs = measured(row.prefill_ms);
    const decodeMs = measured(row.decode_ms);
    const prompt = measured(row.input_tokens);
    const written = measured(row.output_tokens);
    const cachedTokens = measured(row.cached_tokens) ?? 0;
    const read = prefillMs !== null && prefillMs > 0 && prompt !== null && prompt - cachedTokens > 0;
    const write = decodeMs !== null && decodeMs > 0 && written !== null && written > 0;
    if (!read && !write) continue;
    if (read) reads++;
    if (write) writes++;
    prefill += prefillMs ?? 0;
    decode += decodeMs ?? 0;
    input += prompt ?? 0;
    output += written ?? 0;
    cached += cachedTokens;
  }
  if (reads === 0 || writes === 0) return null;
  return {
    items: Math.max(reads, writes), prefill_ms: roundToEven(prefill), decode_ms: roundToEven(decode),
    input_tokens: roundToEven(input), output_tokens: roundToEven(output),
    cached_tokens: roundToEven(cached),
  };
}
