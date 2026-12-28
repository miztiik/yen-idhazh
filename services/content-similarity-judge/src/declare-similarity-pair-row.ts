/** Read persisted pair cells from the preparation CSV without changing their contract. */
import { SimilarityPairRowSchema, type SimilarityPairRow } from "@idhazh/common-contracts/similarity-judge/pair-row";
import { readPairCsv, type DrawPair } from "./read-prepared-pairs";
export * from "@idhazh/common-contracts/similarity-judge/pair-row";

const UNIT_RANGE_NOISE = 1e-9;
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
    rescaled_score: numberCell(row.rescaled_score),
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
