/** Render the draw, score pool and declaration exactly as the collector expects them. */
import { stringify } from "csv-stringify/sync";
import { canonicalSimilarityJson, jsonFloat, pythonFloat } from "./canonical-similarity-json";
import {
  DRAW_VERSION, POOL_VERSION, ScorePoolSchema,
  type DrawAttempt, type DrawSampling, type DrawSlice,
  type DrawSliceStratum, type DrawStratumSummary, type ScorePool,
} from "./declare-similarity-preparation";
import { DRAW_COLUMNS, type DrawPair } from "./read-prepared-pairs";
import { shaText } from "./similarity-digests";

const renderCsv = (rows: DrawPair[]) =>
  Buffer.from(stringify(rows, { columns: [...DRAW_COLUMNS], header: true, record_delimiter: "\n" }));
const blankRow = Object.fromEntries(DRAW_COLUMNS.map(column => [column, ""])) as DrawPair;
export const emptySimilarityCsv = () => renderCsv([]);

export type PreparedDrawPair = {
  pair: {
    leftUrl: string;
    rightUrl: string;
    score: number;
    cosine: number;
    rescaledScore: number | null;
    headline: boolean;
    decisionStratum?: string | null;
    stratumEligibleCount?: number | null;
    stratumSampledCount?: number | null;
    stratumSamplingProbability?: number | null;
  };
  slice: DrawSlice; available: number; judged: number; shard: number;
};

export function similarityCsv(
  rows: readonly PreparedDrawPair[], sampling: DrawSampling, cosineWeight: number, versions: string, scorer: string,
): Buffer {
  return renderCsv(rows.map(({ pair, slice, available, judged, shard }) => ({
    ...blankRow,
    version: DRAW_VERSION, date: sampling.date, run_id: sampling.run_id, work_part_index: String(shard),
    pair_key: shaText(pair.leftUrl + pair.rightUrl), left_url_key: pair.leftUrl, right_url_key: pair.rightUrl,
    similarity_score: pythonFloat(pair.score), cosine: pythonFloat(pair.cosine),
    rescaled_score: pair.rescaledScore === null ? "" : pythonFloat(pair.rescaledScore),
    headline: pair.headline ? "True" : "False", scorer_model: scorer, cosine_weight: pythonFloat(cosineWeight),
    bucket: slice.bucket, slice_low: pythonFloat(slice.low), slice_high: pythonFloat(slice.high),
    slice_pairs_available: String(available), slice_pairs_judged: String(judged),
    lower_threshold_in_force: pythonFloat(sampling.lower_threshold), upper_threshold_in_force: pythonFloat(sampling.merge_floor),
    decision_stratum: pair.decisionStratum ?? "",
    stratum_eligible_count: pair.stratumEligibleCount == null ? "" : String(pair.stratumEligibleCount),
    stratum_sampled_count: pair.stratumSampledCount == null ? "" : String(pair.stratumSampledCount),
    stratum_sampling_probability: pair.stratumSamplingProbability == null ? "" : pythonFloat(pair.stratumSamplingProbability),
    readings_agree: "False", config_versions: versions,
  })));
}

export function formatDrawSamplingForJson(sampling: DrawSampling) {
  return {
    ...sampling,
    lower_anchor: jsonFloat(sampling.lower_anchor),
    lower_threshold: jsonFloat(sampling.lower_threshold),
    merge_floor: jsonFloat(sampling.merge_floor),
    half_width: jsonFloat(sampling.half_width),
    slices: sampling.slices.map(({ bucket, low, high }) => ({
      bucket,
      low: jsonFloat(low),
      high: jsonFloat(high),
    })),
  };
}

export function similaritySamplingBytes(sampling: DrawSampling): Buffer {
  return Buffer.from(canonicalSimilarityJson(formatDrawSamplingForJson(sampling), true));
}

export function similarityPoolBytes(
  key: DrawAttempt,
  histogram: ScorePool["histogram"],
  decisionStrata: readonly DrawStratumSummary[] | null = null,
  sliceStrata: readonly DrawSliceStratum[] | null = null,
): Buffer {
  const payload = ScorePoolSchema.parse({
    ...key,
    version: POOL_VERSION,
    histogram,
    decision_strata: decisionStrata === null ? null : [...decisionStrata],
    slice_strata: sliceStrata === null ? null : [...sliceStrata],
  });
  return Buffer.from(canonicalSimilarityJson({
    ...payload,
    histogram: { ...payload.histogram, edges: histogram.edges.map(jsonFloat) },
    decision_strata: payload.decision_strata === null
      ? null
      : payload.decision_strata.map(entry => ({
        ...entry,
        sampling_probability: jsonFloat(entry.sampling_probability),
      })),
  }, true));
}
