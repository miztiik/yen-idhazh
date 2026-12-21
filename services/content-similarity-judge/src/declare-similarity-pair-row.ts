/** What one persisted pair carries, including old rows with unrecorded token costs. */
import { RunIdSchema, Sha256Schema, SlugSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { parseCompactDiagnostic } from "./canonical-similarity-json";
import { BucketSchema, DRAW_VERSION, JudgeDecisionStratumSchema, Score, UtcDay } from "./declare-similarity-preparation";
import { readPairCsv, type DrawPair } from "./read-prepared-pairs";
import { VerdictSchema } from "./read-similarity-config";
import { shaText } from "./similarity-digests";
import { ReasonText } from "./declare-similarity-reasons";

export const PAIR_ROW_VERSION = "2026-12-21";
export const RECOMPUTED_TOLERANCE = 1e-6;
const UNIT_RANGE_NOISE = 1e-9;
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
    $id: "story-similarity-pair-verdict.schema.json", version: PAIR_ROW_VERSION,
    changelog: [{ version: PAIR_ROW_VERSION, change: "Accept nullable display-only reasons for each non-YES reading." }],
  });
export type SimilarityPairRow = z.infer<typeof SimilarityPairRowSchema>;
export const SimilarityPairRowContract = { schemaVersion: PAIR_ROW_VERSION, schema: SimilarityPairRowSchema };

const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
export const numberCell = (cell: string | undefined) => cell === undefined || cell === "" ? null
  : decimal.test(cell) ? Number(cell) : cell;
const booleanCell = (cell: string) => cell === "" ? null
  : /^(true|t|yes|y|on|1)$/i.test(cell) ? true : /^(false|f|no|n|off|0)$/i.test(cell) ? false : cell;
const nullableText = (cell: string) => cell === "" ? null : cell;
const snapCosine = (cell: string) => {
  const value = numberCell(cell);
  return typeof value === "number" && 1 < Math.abs(value) && Math.abs(value) <= 1 + UNIT_RANGE_NOISE
    ? Math.sign(value) : value;
};

export function typedPairRow(row: DrawPair): SimilarityPairRow {
  return SimilarityPairRowSchema.parse({
    ...row,
    work_part_index: numberCell(row.work_part_index),
    similarity_score: snapCosine(row.similarity_score), cosine: snapCosine(row.cosine),
    headline: booleanCell(row.headline), cosine_weight: numberCell(row.cosine_weight),
    slice_low: numberCell(row.slice_low), slice_high: numberCell(row.slice_high),
    slice_pairs_available: numberCell(row.slice_pairs_available), slice_pairs_judged: numberCell(row.slice_pairs_judged),
    slice_pairs_usable: numberCell(row.slice_pairs_usable), sampling_chance: numberCell(row.sampling_chance),
    lower_threshold_in_force: numberCell(row.lower_threshold_in_force), upper_threshold_in_force: numberCell(row.upper_threshold_in_force),
    decision_stratum: nullableText(row.decision_stratum),
    stratum_eligible_count: numberCell(row.stratum_eligible_count),
    stratum_sampled_count: numberCell(row.stratum_sampled_count),
    stratum_sampling_probability: numberCell(row.stratum_sampling_probability),
    stratum_completed_count: numberCell(row.stratum_completed_count),
    stratum_agreed_count: numberCell(row.stratum_agreed_count),
    verdict: nullableText(row.verdict), verdict_swapped: nullableText(row.verdict_swapped), readings_agree: booleanCell(row.readings_agree),
    verdict_reason: nullableText(row.verdict_reason), verdict_swapped_reason: nullableText(row.verdict_swapped_reason),
    first_token_margin: numberCell(row.first_token_margin), judge_model: nullableText(row.judge_model),
    prompt_digest: nullableText(row.prompt_digest), grammar_digest: nullableText(row.grammar_digest),
    decode_seconds: numberCell(row.decode_seconds), tokens_in: numberCell(row.tokens_in), tokens_out: numberCell(row.tokens_out),
    judge_temperature: numberCell(row.judge_temperature), grammar_applied: booleanCell(row.grammar_applied),
    first_token_probabilities: nullableText(row.first_token_probabilities), thinking_spans: numberCell(row.thinking_spans),
    judge_policy_version: nullableText(row.judge_policy_version),
  });
}

export const readSimilarityPairRows = (bytes: Buffer) => readPairCsv(bytes, true).map(typedPairRow);
