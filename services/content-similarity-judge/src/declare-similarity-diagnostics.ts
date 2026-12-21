/** Which typed diagnostics may occupy compact JSON text cells in the night's reading? */
import { RunIdSchema, Sha256Schema, SlugSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { parseCompactDiagnostic } from "./canonical-similarity-json";
import { UpperFitMeaning } from "./declare-similarity-history";
import { Count, numericallyEqual, Share } from "./declare-similarity-pair-row";
import { BucketSchema, JUDGE_DECISION_STRATA, JudgeDecisionStratumSchema, Score, UtcDay } from "./declare-similarity-preparation";
import { VerdictSchema } from "./read-similarity-config";
import { MAX_FIT_PAIRS, MAX_SCORE_BASELINE_DAYS, ProbabilityBins } from "./read-similarity-preparation-settings";
import { MAX_CANARY_PAIRS } from "./declare-similarity-canaries";

export const SampleStatus = z.enum(["measured", "not_filed", "draw_mismatch"]);
export const DriftStatus = z.enum(["measured", "no_histogram", "empty_pool", "insufficient_baseline"]);
export const ProbabilityStatus = z.enum(["measured", "no_reference_fit", "no_eligible_pairs"]);

export const readDiagnostic = <T>(text: string, schema: z.ZodType<T>) => schema.parse(parseCompactDiagnostic(text));
export const DiagnosticText = (schema: z.ZodType) => z.string().refine(text => {
  try { readDiagnostic(text, schema); return true; }
  catch { return false; }
}, { message: "Expected canonical JSON diagnostic evidence", abort: true });

export const CanaryAnswers = z.record(SlugSchema, z.tuple([
  VerdictSchema.nullable(), VerdictSchema.nullable(), Share.nullable(), Share.nullable(), Count.nullable(), Count,
])).refine(answers => Object.keys(answers).length > 0);
export const CanaryExpectations = z.record(SlugSchema, VerdictSchema).refine(expected =>
  Object.keys(expected).length >= 1 && Object.keys(expected).length <= MAX_CANARY_PAIRS);
export const MergeFloorSupport = z.strictObject({
  width: Score.positive(), first_date: UtcDay.nullable(), nights_used: Count,
  usable_below: Count, usable_at_or_above: Count,
}).refine(value => {
  const usable = value.usable_below + value.usable_at_or_above;
  return (value.first_date === null) === (value.nights_used === 0)
    && (usable === 0) === (value.nights_used === 0) && usable >= value.nights_used;
});
const SliceFields = z.strictObject({
  bucket: BucketSchema, low: Score, high: Score, available: Count, drawn: Count.positive(),
  yes: Count, no: Count, unclear: Count, split: Count, refused: Count,
});
export type SliceOutcome = z.infer<typeof SliceFields>;
export const returnedFromSlice = (part: SliceOutcome) => part.yes + part.no + part.unclear + part.split + part.refused;
const SliceOutcome = SliceFields.refine(part => part.low < part.high && part.drawn <= part.available
  && returnedFromSlice(part) <= part.drawn);
export const SliceOutcomes = z.strictObject({ slices: z.array(SliceOutcome) }).refine(({ slices }) =>
  slices.every((part, i) => i === 0 || slices[i - 1]!.high <= part.low));
const StratumOutcomeFields = z.strictObject({
  stratum: JudgeDecisionStratumSchema,
  eligible_count: Count,
  sampled_count: Count,
  sampling_probability: Share,
  completed_count: Count,
  agreed_count: Count,
  yes: Count,
  no: Count,
  unclear: Count,
  split: Count,
  refused: Count,
  estimated_yes_rate: Share.nullable().default(null),
}).refine(entry =>
  entry.sampled_count <= entry.eligible_count
  && entry.completed_count <= entry.sampled_count
  && numericallyEqual(entry.sampling_probability, entry.eligible_count === 0 ? 0 : entry.sampled_count / entry.eligible_count)
  && entry.completed_count === entry.yes + entry.no + entry.unclear + entry.split + entry.refused
  && entry.agreed_count === entry.yes + entry.no + entry.unclear);
export type DecisionStratumOutcome = z.infer<typeof StratumOutcomeFields>;
export const DecisionStrataOutcomes = z.strictObject({
  strata: z.array(StratumOutcomeFields).length(JUDGE_DECISION_STRATA.length),
}).refine(({ strata }) => strata.every((entry, idx) => entry.stratum === JUDGE_DECISION_STRATA[idx]));
export const ScoreDriftBaseline = z.strictObject({
  sources: z.array(z.strictObject({ date: UtcDay, run_id: RunIdSchema, histogram_sha256: Sha256Schema })).max(MAX_SCORE_BASELINE_DAYS),
  required_days: Count.min(1).max(MAX_SCORE_BASELINE_DAYS),
  share_floor: z.number().gt(0).lt(1),
}).refine(({ sources, required_days }) => sources.length <= required_days
  && sources.every((source, i) => i === 0 || sources[i - 1]!.date > source.date));
export const UpperFitEvidence = z.strictObject({
  meaning_stamp: UpperFitMeaning,
  judge_temperature: z.number().min(0).max(2),
  pair_keys: z.array(Sha256Schema).min(1).max(MAX_FIT_PAIRS),
  low: Score, high: Score, yes: Count,
}).refine(fit => fit.low <= fit.high && fit.yes <= fit.pair_keys.length
  && fit.pair_keys.every((key, i) => i === 0 || fit.pair_keys[i - 1]! < key));
export const JudgeProbabilityEvidence = z.strictObject({
  source_date: UtcDay, source_run_id: RunIdSchema, fit_sha256: Sha256Schema,
  pairs: Count, yes: Count, bins: ProbabilityBins,
}).refine(evidence => evidence.yes <= evidence.pairs);
