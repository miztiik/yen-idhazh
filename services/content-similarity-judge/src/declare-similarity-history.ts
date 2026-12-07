/** Read the bounded ledger's domain values that can settle a night or guide a draw. */
import { Sha256Schema, SlugSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import {
  BucketSchema, DrawAttemptSchema, DrawSliceSchema, Score, ScoreIntervalSchema, UtcDay, compareText, sameAttempt,
  type DrawAttempt,
} from "./declare-similarity-preparation";
import { shaText } from "./similarity-digests";

export type CouncilLedgerRead = (
  name: string, dates: readonly string[], options?: { rawOnly?: boolean },
) => Promise<{ rows: Array<{ date: string; run_id: string; attempt: number; row: Record<string, unknown> }>; complete: boolean }>;
export const PAIR_LEDGER = "pair-verdicts";
export const THRESHOLD_LEDGER = "threshold-history";
const LedgerRecord = z.object({ ...DrawAttemptSchema.shape, row: z.record(z.string(), z.unknown()) });
export const LedgerResult = z.object({ rows: z.array(LedgerRecord), complete: z.boolean() });
const Identity = z.object({ version: UtcDay, date: DrawAttemptSchema.shape.date, run_id: DrawAttemptSchema.shape.run_id });
const Share = z.number().min(0).max(1);
const PositiveCount = z.int().positive();
const RECOMPUTED_TOLERANCE = 1e-6;
const near = (a: number, b: number) => Math.abs(a - b) <= RECOMPUTED_TOLERANCE;
export const FiledPair = Identity.extend({
  work_part_index: z.int().nonnegative(),
  pair_key: Sha256Schema, left_url_key: Sha256Schema, right_url_key: Sha256Schema,
  similarity_score: Score, cosine: Score, headline: z.boolean(), scorer_model: SlugSchema, cosine_weight: Share,
  bucket: BucketSchema, slice_low: z.number(), slice_high: z.number(),
  slice_pairs_available: PositiveCount, slice_pairs_judged: PositiveCount,
  slice_pairs_usable: z.int().nonnegative().nullish(), sampling_chance: Share.nullish(),
  lower_threshold_in_force: Score, upper_threshold_in_force: Score,
}).refine(row => row.left_url_key < row.right_url_key && row.pair_key === shaText(row.left_url_key + row.right_url_key)
  && near(row.similarity_score, row.headline ? 1 : row.cosine * row.cosine_weight)
  && row.slice_low < row.slice_high && row.slice_low - RECOMPUTED_TOLERANCE <= row.similarity_score
  && row.similarity_score <= row.slice_high + RECOMPUTED_TOLERANCE && row.lower_threshold_in_force < row.upper_threshold_in_force
  && (row.bucket !== "fully_dissimilar" || row.slice_high <= row.lower_threshold_in_force + RECOMPUTED_TOLERANCE)
  && (row.bucket !== "fully_similar" || row.slice_low >= row.upper_threshold_in_force - RECOMPUTED_TOLERANCE)
  && row.slice_pairs_judged <= row.slice_pairs_available
  && (row.slice_pairs_usable == null) === (row.sampling_chance == null)
  && (row.slice_pairs_usable == null || (row.slice_pairs_usable <= row.slice_pairs_judged
    && near(row.sampling_chance!, row.slice_pairs_usable / row.slice_pairs_available))));
export const ThresholdRow = Identity.extend({
  lower_threshold_after: Score, upper_threshold_after: Score,
  pairs_drawn: z.int().nonnegative().nullish(),
  draw_sampling: z.string().nullish(), judge_feedback: z.string().nullish(),
}).refine(row => row.lower_threshold_after < row.upper_threshold_after);

const splitRun = (run: string) => [run.slice(0, 10), run.slice(11).replace(/^0+/, "")] as const;
export function compareInvocations(left: DrawAttempt, right: DrawAttempt) {
  const [ld, ln] = splitRun(left.run_id), [rd, rn] = splitRun(right.run_id);
  return compareText(ld, rd) || ln.length - rn.length || compareText(ln, rn) || left.attempt - right.attempt;
}
const orderedAttempts = (attempts: readonly DrawAttempt[]) => {
  const distinct = new Set(attempts.map(key => `${key.date}/${key.run_id}/${key.attempt}`));
  return distinct.size === attempts.length && attempts.every((key, i) => i === 0
    || (attempts[i - 1]!.date <= key.date && compareInvocations(attempts[i - 1]!, key) <= 0));
};
export const UpperFitMeaning = z.strictObject({
  judge_model: SlugSchema, scorer_model: SlugSchema, prompt_digest: Sha256Schema, grammar_digest: Sha256Schema,
  cosine_weight: Share, judge_policy_version: UtcDay,
});
export type JudgeMeaning = z.infer<typeof UpperFitMeaning> & { judge_temperature: number };
export type UpperFitMeaning = z.infer<typeof UpperFitMeaning>;
export const FrozenProposal = z.strictObject({
  candidate: Score, affected_intervals: z.array(ScoreIntervalSchema).min(1),
  discovery_attempts: z.array(DrawAttemptSchema).min(1),
  proposal_attempt: DrawAttemptSchema, confirmation_attempts: z.array(DrawAttemptSchema), evidence_sha256: Sha256Schema,
}).refine(proposal => {
  const confirmations = [proposal.proposal_attempt, ...proposal.confirmation_attempts];
  return orderedAttempts(proposal.discovery_attempts) && sameAttempt(proposal.discovery_attempts.at(-1)!, proposal.proposal_attempt)
    && orderedAttempts(confirmations) && confirmations.every((key, i) => i === 0 || confirmations[i - 1]!.date < key.date);
});
const Bound = z.strictObject({
  reference: Score, target_yes_share: z.number().gt(0).lt(1), unresolved_interval: DrawSliceSchema.nullable().default(null),
});
const BoundResult = z.discriminatedUnion("status", [
  Bound.extend({ status: z.literal("hold"), reason: z.string().regex(/^[a-z][a-z0-9_]*$/),
    evidence_attempts: z.array(DrawAttemptSchema).refine(orderedAttempts) }),
  Bound.extend({ status: z.enum(["checking", "recommend"]), proposal: FrozenProposal }),
]).refine(bound => {
  if (bound.status === "hold") return true;
  const { candidate, affected_intervals: slices } = bound.proposal;
  return slices[0]!.low === Math.min(bound.reference, candidate) && slices.at(-1)!.high === Math.max(bound.reference, candidate)
    && slices.every((one, i) => i === 0 || slices[i - 1]!.high === one.low);
});
export const FEEDBACK_VERSION = "2026-11-29";
export const JudgeFeedback = z.strictObject({
  version: z.literal(FEEDBACK_VERSION),
  meaning_stamp: UpperFitMeaning.nullable().default(null),
  judge_temperature: z.number().min(0).max(2).nullable().default(null),
  lower: BoundResult, upper: BoundResult,
}).refine(value => (value.meaning_stamp === null) === (value.judge_temperature === null)
  && (value.meaning_stamp !== null || value.lower.status === "hold" && value.upper.status === "hold"));
export type JudgeFeedback = z.infer<typeof JudgeFeedback>;
export type BoundFeedback = z.infer<typeof BoundResult>;

export function evidenceThrough(feedback: JudgeFeedback, key: DrawAttempt) {
  return [feedback.lower, feedback.upper].every(bound => {
    const refs = bound.status === "hold" ? bound.evidence_attempts
      : [...bound.proposal.discovery_attempts, ...bound.proposal.confirmation_attempts];
    return refs.every(ref => ref.date <= key.date && compareInvocations(ref, key) <= 0);
  });
}
