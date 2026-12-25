/** Read the declared fit, drift and retry windows, overlaying only the reviewed digest. */
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { PAIR_LEDGER, THRESHOLD_LEDGER } from "./declare-similarity-history";
import { SimilarityPairRowSchema, type SimilarityPairRow } from "./declare-similarity-pair-row";
import { DrawAttemptSchema, UtcDay, type DrawAttempt } from "./declare-similarity-preparation";
import type { SimilarityInputDays, SimilaritySettlementReader } from "./declare-similarity-settlement";
import { readStoredThreshold } from "./declare-similarity-threshold-row";
import { sameScoreRecipe } from "./identify-similarity-score";
import { maxEvidenceDays, type ReviewJudgeKnobs } from "./read-similarity-preparation-settings";
import { evidenceDays, lookbackDays } from "./select-threshold-evidence";

export type Stored<T> = { key: DrawAttempt; row: T };
export const attemptKey = ({ date, run_id, attempt }: DrawAttempt) => `${date}/${run_id}/${attempt}`;
function reviewDays(date: string, config: ReviewJudgeKnobs) {
  const night = UtcDay.parse(date);
  const fitSpan = Math.max(config.draw.thresholds_lookback_days, config.thresholds.pull_window_nights);
  const pairs = evidenceDays(night, maxEvidenceDays(config.thresholds));
  const history = lookbackDays(night, Math.max(fitSpan, config.diagnostics.score_baseline_lookback_days));
  const thresholdInputs = [...new Set([...history, ...pairs])].sort();
  return { pairs, history, thresholdInputs, fit: lookbackDays(night, fitSpan) };
}
export function similarityInputDays(date: string, config: ReviewJudgeKnobs): SimilarityInputDays[] {
  const { pairs, thresholdInputs } = reviewDays(date, config);
  return [
    { ledger: PAIR_LEDGER, dates: pairs },
    { ledger: PAIR_LEDGER, dates: pairs, rawOnly: true },
    { ledger: THRESHOLD_LEDGER, dates: thresholdInputs },
    { ledger: THRESHOLD_LEDGER, dates: pairs, rawOnly: true },
  ];
}

type Input = Awaited<ReturnType<SimilaritySettlementReader>>;
function typedRows<T>(source: Input, dates: readonly string[], ledger: string,
  parse: (value: Record<string, unknown>, key: DrawAttempt) => T, scorer?: string) {
  let complete = source.complete;
  const named = new Set(dates), rows: Stored<T>[] = [];
  for (const { date, run_id, attempt, row } of source.rows) {
    if (scorer !== undefined && !sameScoreRecipe(scorer, row.scorer_model)) continue;
    try {
      const key = DrawAttemptSchema.parse({ date, run_id, attempt });
      if (!named.has(key.date)) throw new Error("Similarity reader returned an undeclared day");
      rows.push({ key, row: parse(row, key) });
    } catch {
      complete = false;
      writeEventLine({ stage: "review-thresholds", ledger, date, reason: "invalid_stored_row" });
    }
  }
  return { rows, complete };
}

function parsePair(value: Record<string, unknown>, key: DrawAttempt) {
  const row = SimilarityPairRowSchema.parse(value);
  if (row.date !== key.date || row.run_id !== key.run_id) throw new Error("Pair does not name its stored digest and run");
  return row;
}

/**
 * The pinned reader cannot see an uncommitted write. Recreate the raw day after the one
 * admitted writer's save: a later attempt replaces that run's raw batch, never the packed day.
 */
function currentRaw(prior: readonly Stored<SimilarityPairRow>[], current: DrawAttempt, filed: readonly SimilarityPairRow[] | null) {
  if (!filed?.length || prior.some(one => one.key.run_id === current.run_id && one.key.attempt > current.attempt)) return prior;
  return [...prior.filter(one => one.key.run_id !== current.run_id), ...filed.map(row => ({ key: current, row }))];
}

export async function readReviewHistory(reader: SimilaritySettlementReader, current: DrawAttempt, config: ReviewJudgeKnobs,
  filed: readonly SimilarityPairRow[] | null, modern: boolean, scorer?: string) {
  const { date } = current;
  const days = reviewDays(date, config);
  const historyDays = modern ? days.thresholdInputs : days.history;
  const priorDays = days.pairs.slice(0, -1);
  const [pairInput, packedInput, rawInput, thresholdInput, retryInput] = await Promise.all([
    reader(PAIR_LEDGER, priorDays), reader(PAIR_LEDGER, [date], { packedOnly: true }),
    reader(PAIR_LEDGER, [date], { rawOnly: true }), reader(THRESHOLD_LEDGER, historyDays),
    modern ? reader(THRESHOLD_LEDGER, [date], { rawOnly: true }) : Promise.resolve({ rows: [], complete: true }),
  ]);
  const pairs = typedRows(pairInput, priorDays, PAIR_LEDGER, parsePair, scorer);
  const packed = typedRows(packedInput, [date], PAIR_LEDGER, parsePair, scorer);
  const raw = typedRows(rawInput, [date], PAIR_LEDGER, parsePair, scorer);
  const thresholds = typedRows(thresholdInput, historyDays, THRESHOLD_LEDGER, readStoredThreshold, scorer);
  const retry = typedRows(retryInput, [date], THRESHOLD_LEDGER, readStoredThreshold, scorer);
  const rawAfterSave = currentRaw(raw.rows, current, filed);
  let saved = thresholds.rows;
  if (retry.rows.length) {
    const sameDay = new Map(saved.filter(one => one.key.date === date).map(one => [one.row.run_id, one]));
    for (const one of retry.rows) {
      const prior = sameDay.get(one.row.run_id);
      if (prior === undefined || prior.key.attempt <= one.key.attempt) {
        sameDay.delete(one.row.run_id);
        sameDay.set(one.row.run_id, one);
      }
    }
    saved = [...saved.filter(one => one.key.date !== date), ...sameDay.values()];
  }
  const driftDates = new Set(days.history), fitDates = new Set(days.fit);
  const history = saved.filter(one => driftDates.has(one.key.date)).map(one => one.row);
  const window = [...pairs.rows, ...packed.rows, ...rawAfterSave].map(one => one.row);
  return {
    days: days.pairs, pairRows: pairs.rows, window, saved, history,
    fitHistory: history.filter(one => fitDates.has(one.date)),
    complete: pairs.complete && packed.complete && raw.complete && thresholds.complete && retry.complete,
  };
}
export type ReviewHistory = Awaited<ReturnType<typeof readReviewHistory>>;

export async function readExactPairAttempts(reader: SimilaritySettlementReader, attempts: readonly DrawAttempt[], scorer: string) {
  const dates = [...new Set(attempts.map(key => key.date))].sort();
  return typedRows(await reader(PAIR_LEDGER, dates, { exactAttempts: attempts }), dates, PAIR_LEDGER, parsePair, scorer);
}
export async function readExactThresholdAttempt(reader: SimilaritySettlementReader, key: DrawAttempt, scorer: string) {
  return typedRows(await reader(THRESHOLD_LEDGER, [key.date], { exactAttempts: [key] }),
    [key.date], THRESHOLD_LEDGER, readStoredThreshold, scorer);
}
