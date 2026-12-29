/** What one persisted pair carries, including old rows with unrecorded token costs. */
import { RunIdSchema, Sha256Schema, SlugSchema } from "../schemas/primitives";
import { z } from "zod";
import { parseCompactDiagnostic } from "./canonical-json";
import { BucketSchema, DRAW_VERSION, JudgeDecisionStratumSchema, Score, UtcDay } from "./preparation";
import { SameEventVerdictSchema as VerdictSchema } from "../schemas/similarity-judge-evaluation.schema";
import { shaText } from "./digests";
import { ReasonText } from "./reasons";

export const PAIR_ROW_VERSION = "2026-12-28";
export const PAIR_ROW_SCHEMA_STEM = "story-similarity-pair-verdict";
export const RECOMPUTED_TOLERANCE = 1e-6;
export const numericallyEqual = (a: number, b: number) => Math.abs(a - b) <= RECOMPUTED_TOLERANCE;
export const Share = z.number().min(0).max(1);
export const Count = z.int().nonnegative();
export const Nonnegative = z.number().nonnegative();
export const RowIdentity = {
  version: UtcDay.refine(day => day <= DRAW_VERSION),
  date: UtcDay,
  run_id: RunIdSchema,
};
const Segment = "[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*";
const PathPattern = new RegExp(`^${Segment}(?:/${Segment})*$`);
export const ConfigVersionsText = z.string().refine(text => {
  try {
    const values = z.record(z.string().regex(PathPattern), z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
      .parse(parseCompactDiagnostic(text));
    return Object.keys(values).length !== 0;
  } catch { return false; }
}, "Expected compact JSON with named configuration revisions");

const nullable = <T extends z.ZodType>(schema: T) => schema.nullable().prefault(null as z.input<T> | null);
const PositiveCount = z.int().positive();
export const SimilarityPairRowSchema = z.strictObject({
  ...RowIdentity,
  version: UtcDay.refine(day => day <= PAIR_ROW_VERSION),
  work_part_index: Count,
  pair_key: Sha256Schema,
  left_url_key: Sha256Schema,
  right_url_key: Sha256Schema,
  similarity_score: Score,
  cosine: Score,
  rescaled_score: nullable(Score),
  headline: z.boolean(),
  scorer_model: SlugSchema,
  cosine_weight: Share,
  bucket: BucketSchema,
  slice_low: z.number(),
  slice_high: z.number(),
  slice_pairs_available: PositiveCount,
  slice_pairs_judged: PositiveCount,
  slice_pairs_usable: nullable(Count),
  sampling_chance: nullable(Share),
  lower_threshold_in_force: Score,
  upper_threshold_in_force: Score,
  decision_stratum: nullable(JudgeDecisionStratumSchema),
  stratum_eligible_count: nullable(PositiveCount),
  stratum_sampled_count: nullable(PositiveCount),
  stratum_sampling_probability: nullable(Share),
  stratum_completed_count: nullable(Count),
  stratum_agreed_count: nullable(Count),
  verdict: nullable(VerdictSchema),
  verdict_swapped: nullable(VerdictSchema),
  readings_agree: z.boolean().default(false),
  verdict_reason: nullable(ReasonText),
  verdict_swapped_reason: nullable(ReasonText),
  first_token_margin: nullable(Share),
  judge_model: nullable(SlugSchema),
  prompt_digest: nullable(Sha256Schema),
  grammar_digest: nullable(Sha256Schema),
  decode_seconds: nullable(Nonnegative),
  tokens_in: nullable(Count),
  tokens_out: nullable(Count),
  judge_temperature: nullable(Nonnegative),
  grammar_applied: nullable(z.boolean()),
  first_token_probabilities: nullable(z.string().min(1).max(1024).regex(/^[\x20-\x7e]+$/)),
  thinking_spans: nullable(Count),
  judge_policy_version: nullable(UtcDay),
  config_versions: ConfigVersionsText,
}).refine(row => row.left_url_key < row.right_url_key && row.pair_key === shaText(row.left_url_key + row.right_url_key)
  && numericallyEqual(row.similarity_score, row.headline ? 1 : row.cosine * row.cosine_weight)
  && (row.rescaled_score === null || !row.headline || numericallyEqual(row.rescaled_score, 1))
  && row.slice_low < row.slice_high && row.slice_low - RECOMPUTED_TOLERANCE <= row.similarity_score
  && row.similarity_score <= row.slice_high + RECOMPUTED_TOLERANCE && row.lower_threshold_in_force < row.upper_threshold_in_force
  && (row.bucket !== "fully_dissimilar" || row.slice_high <= row.lower_threshold_in_force + RECOMPUTED_TOLERANCE)
  && (row.bucket !== "fully_similar" || row.slice_low >= row.upper_threshold_in_force - RECOMPUTED_TOLERANCE)
  && row.slice_pairs_judged <= row.slice_pairs_available
  && (row.slice_pairs_usable === null) === (row.sampling_chance === null)
  && (row.slice_pairs_usable === null || (row.slice_pairs_usable <= row.slice_pairs_judged
    && (!row.readings_agree || row.slice_pairs_usable >= 1)
    && numericallyEqual(row.sampling_chance!, row.slice_pairs_usable / row.slice_pairs_available))),
"Pair identity, scoring terms, slice and chance must agree")
  .refine(row => {
    const drawCells = [
      row.decision_stratum,
      row.stratum_eligible_count,
      row.stratum_sampled_count,
      row.stratum_sampling_probability,
    ];
    const present = drawCells.filter(cell => cell !== null).length;
    if (present === 0) {
      return row.stratum_completed_count === null && row.stratum_agreed_count === null;
    }
    if (present !== drawCells.length) return false;
    if (
      row.stratum_sampled_count! > row.stratum_eligible_count!
      || !numericallyEqual(row.stratum_sampling_probability!, row.stratum_sampled_count! / row.stratum_eligible_count!)
    ) {
      return false;
    }
    if ((row.stratum_completed_count === null) !== (row.stratum_agreed_count === null)) return false;
    if ((row.stratum_completed_count === null) !== (row.slice_pairs_usable === null)) return false;
    if (row.stratum_completed_count !== null && row.stratum_agreed_count !== null) {
      if (
        row.stratum_completed_count > row.stratum_sampled_count!
        || row.stratum_agreed_count > row.stratum_completed_count
        || (row.readings_agree && row.stratum_agreed_count < 1)
      ) {
        return false;
      }
    }
    return true;
  }, "Decision stratum counts and sampling probability must agree")
  .refine(row => {
    const stamps = [row.judge_model, row.prompt_digest, row.grammar_digest, row.judge_policy_version];
    const hasStamp = stamps.filter(cell => cell !== null).length;
    const valid = row.verdict !== null && row.verdict_swapped !== null;
    return (row.tokens_in === null) === (row.tokens_out === null)
      && (hasStamp === 0
        ? row.tokens_in === null && row.verdict === null && row.verdict_swapped === null
          && !row.readings_agree && row.grammar_applied === null
        : hasStamp === stamps.length && row.grammar_applied === valid
          && row.readings_agree === (valid && row.verdict === row.verdict_swapped));
  }, "The verdict, judge stamp and paired token costs must agree")
  .refine(row => (row.verdict_reason === null || row.verdict === "NO" || row.verdict === "UNCLEAR")
    && (row.verdict_swapped_reason === null || row.verdict_swapped === "NO" || row.verdict_swapped === "UNCLEAR"),
  "A reason needs a NO or UNCLEAR reading").meta({
    $id: `${PAIR_ROW_SCHEMA_STEM}.schema.json`, version: PAIR_ROW_VERSION,
    changelog: [
      { version: PAIR_ROW_VERSION, change: "Add nullable rescaled_score, the score the grouping pass compares with floor_min.",
        why: "The fold line is set against this score, and a row cannot rebuild it from its plain similarity." },
      { version: "2026-12-21", change: "Accept nullable display-only reasons for each non-YES reading." },
    ],
  });
export type SimilarityPairRow = z.infer<typeof SimilarityPairRowSchema>;
export const SimilarityPairRowContract = { schemaVersion: PAIR_ROW_VERSION, schema: SimilarityPairRowSchema };
