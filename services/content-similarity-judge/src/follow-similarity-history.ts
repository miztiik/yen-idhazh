/** Follow the latest earlier learned threshold and steer only with compatible saved holds. */
import { isDeepStrictEqual } from "node:util";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { parseCompactDiagnostic } from "./canonical-similarity-json";
import {
  type CouncilLedgerRead, FiledPair, JudgeFeedback, type JudgeMeaning, LedgerResult, PAIR_LEDGER, THRESHOLD_LEDGER,
  ThresholdRow, compareInvocations,
} from "./declare-similarity-history";
import { DrawAttemptSchema, DrawSamplingSchema, sameAttempt, type DrawAttempt, type DrawSampling, type DrawSlice } from "./declare-similarity-preparation";
import { sameScoreRecipe } from "./identify-similarity-score";
import { utcDaysBefore } from "./read-similarity-corpus";
import type { ThresholdKnobs } from "./read-similarity-preparation-settings";

function reportInvalid(ledger: string, part: string) {
  writeEventLine({ stage: "similarity-prepare", ledger, reason: `invalid_${part}` });
}

export async function filedSimilarityDates(readLedger: CouncilLedgerRead, dates: readonly string[]) {
  const sources = await Promise.all([
    readLedger(PAIR_LEDGER, dates),
    readLedger(PAIR_LEDGER, dates, { rawOnly: true }),
  ]);
  const named = new Set(dates), filed = new Set<string>();
  for (const source of sources) {
    for (const { date, run_id, attempt, row } of LedgerResult.parse(source).rows) {
      const pair = FiledPair.safeParse(row);
      if (!named.has(date) || !DrawAttemptSchema.safeParse({ date, run_id, attempt }).success
        || !pair.success || pair.data.date !== date || pair.data.run_id !== run_id) {
        reportInvalid(PAIR_LEDGER, "pair");
        continue;
      }
      filed.add(date);
    }
  }
  return filed;
}

type History = { key: DrawAttempt; lower: number; draw: DrawSampling | undefined; feedback: JudgeFeedback | undefined };
type FeedbackGap = readonly [section: DrawSlice, reference: number];
function savedFeedback(text: string, key: DrawAttempt): JudgeFeedback | undefined {
  try {
    const feedback = JudgeFeedback.parse(parseCompactDiagnostic(text));
    for (const bound of [feedback.lower, feedback.upper]) {
      const inputs = bound.status === "hold" ? bound.evidence_attempts
        : [...bound.proposal.discovery_attempts, ...bound.proposal.confirmation_attempts];
      if (inputs.some(source => source.date > key.date || compareInvocations(source, key) > 0)) {
        throw new Error("Similarity feedback names future evidence");
      }
    }
    return feedback;
  } catch {
    reportInvalid(THRESHOLD_LEDGER, "judge_feedback");
    return undefined;
  }
}

export async function followSimilarityHistory(readLedger: CouncilLedgerRead, date: string, days: number, scorer?: string) {
  const window = utcDaysBefore(date, days).reverse();
  const source = LedgerResult.parse(await readLedger(THRESHOLD_LEDGER, window));
  const named = new Set(window);
  let latest: History | undefined, complete = source.complete;
  for (const { date, run_id, attempt, row } of source.rows) {
    if (scorer !== undefined && !sameScoreRecipe(scorer, row.scorer_model)) continue;
    let found: History;
    try {
      const key = DrawAttemptSchema.parse({ date, run_id, attempt });
      const entry = ThresholdRow.parse(row);
      if (!named.has(date) || entry.date !== date || entry.run_id !== run_id) throw new Error("Similarity ledger identity differs");
      const draw = entry.draw_sampling == null ? undefined : DrawSamplingSchema.parse(parseCompactDiagnostic(entry.draw_sampling));
      if (draw && (!sameAttempt(key, draw) || (entry.pairs_drawn ?? 0) > draw.pair_budget)) {
        throw new Error("Similarity prior draw does not belong to its threshold row");
      }
      found = { key, lower: entry.lower_threshold_after, draw,
        feedback: entry.judge_feedback == null ? undefined : savedFeedback(entry.judge_feedback, key) };
    } catch {
      reportInvalid(THRESHOLD_LEDGER, "threshold");
      complete = false;
      continue;
    }
    // The bounded ledger preserves filing order within each digest, not numeric run order.
    if (latest === undefined || found.key.date >= latest.key.date) latest = found;
  }
  return { latest, complete };
}

export async function similarityFeedback(
  history: Awaited<ReturnType<typeof followSimilarityHistory>>,
  sampling: Pick<DrawSampling, keyof DrawAttempt | "merge_floor" | "lower_threshold">, rules: ThresholdKnobs,
  reading: () => Promise<JudgeMeaning>,
): Promise<{ source: DrawAttempt; gaps: FeedbackGap[] } | undefined> {
  const { latest, complete } = history;
  if (!complete || !latest?.draw || !latest.feedback || latest.key.date >= sampling.date
    || compareInvocations(latest.key, sampling) > 0) return;
  const { lower, upper, meaning_stamp, judge_temperature } = latest.feedback;
  if (lower.reference !== latest.draw.lower_threshold || upper.reference !== latest.draw.merge_floor
    || lower.reference !== sampling.lower_threshold || upper.reference !== sampling.merge_floor) return;
  const gaps: FeedbackGap[] = [];
  for (const [bound, target] of [[lower, rules.lower_share_level], [upper, rules.upper_share_level]] as const) {
    const last = bound.status === "hold" ? bound.evidence_attempts.at(-1) : undefined;
    if (last !== undefined && bound.unresolved_interval !== null && bound.target_yes_share === target
      && sameAttempt(last, latest.key)) gaps.push([bound.unresolved_interval, bound.reference]);
  }
  if (!gaps.length) return;
  const { judge_temperature: temperature, ...meaning } = await reading();
  if (temperature !== judge_temperature || !isDeepStrictEqual(meaning, meaning_stamp)) return;
  return { source: latest.key, gaps };
}
