/** Render the draw, score pool and declaration exactly as the collector expects them. */
import { stringify } from "csv-stringify/sync";
import { canonicalSimilarityJson, jsonFloat, pythonFloat } from "./canonical-similarity-json";
import {
  bisectRight, DRAW_VERSION, POOL_VERSION, ScorePoolSchema, type DrawAttempt, type DrawSampling,
} from "./declare-similarity-preparation";
import type { DrawnPair } from "./deal-similarity-draw";
import { DRAW_COLUMNS, type DrawPair } from "./read-prepared-pairs";
import type { AssembleKnobs } from "./read-similarity-preparation-settings";
import { clipScore, ENCODER_REVISION, SCORER_MODEL, type ScoredPair } from "./score-similarity-pool";
import { shaText } from "./similarity-digests";

const renderCsv = (rows: DrawPair[]) =>
  Buffer.from(stringify(rows, { columns: [...DRAW_COLUMNS], header: true, record_delimiter: "\n" }));
const blankRow = Object.fromEntries(DRAW_COLUMNS.map(column => [column, ""])) as DrawPair;
export const emptySimilarityCsv = () => renderCsv([]);

export function similarityCsv(rows: readonly DrawnPair[], sampling: DrawSampling, cosineWeight: number, versions: string): Buffer {
  return renderCsv(rows.map(({ pair, slice, available, judged, shard }) => ({
    ...blankRow,
    version: DRAW_VERSION, date: sampling.date, run_id: sampling.run_id, work_part_index: String(shard),
    pair_key: shaText(pair.leftUrl + pair.rightUrl), left_url_key: pair.leftUrl, right_url_key: pair.rightUrl,
    similarity_score: pythonFloat(clipScore(pair.score)), cosine: pythonFloat(clipScore(pair.cosine)),
    headline: pair.headline ? "True" : "False", scorer_model: SCORER_MODEL, cosine_weight: pythonFloat(cosineWeight),
    bucket: slice.bucket, slice_low: pythonFloat(slice.low), slice_high: pythonFloat(slice.high),
    slice_pairs_available: String(available), slice_pairs_judged: String(judged),
    lower_threshold_in_force: pythonFloat(sampling.lower_threshold), upper_threshold_in_force: pythonFloat(sampling.merge_floor),
    readings_agree: "False", config_versions: versions,
  })));
}

export function similaritySamplingBytes(sampling: DrawSampling): Buffer {
  return Buffer.from(canonicalSimilarityJson({
    ...sampling,
    lower_anchor: jsonFloat(sampling.lower_anchor), lower_threshold: jsonFloat(sampling.lower_threshold),
    merge_floor: jsonFloat(sampling.merge_floor), half_width: jsonFloat(sampling.half_width),
    slices: sampling.slices.map(({ bucket, low, high }) => ({ bucket, low: jsonFloat(low), high: jsonFloat(high) })),
  }, true));
}

export function similarityPoolBytes(key: DrawAttempt, pool: readonly ScoredPair[], bins: number, knobs: AssembleKnobs): Buffer {
  const edges = Array.from({ length: bins + 1 }, (_, index) => (2 * index - bins) / bins);
  const interior = edges.slice(1, -1), counts = Array<number>(bins).fill(0);
  for (const pair of pool) {
    const i = bisectRight(interior, clipScore(pair.score));
    counts[i] = counts[i]! + 1;
  }
  const stamp = shaText(canonicalSimilarityJson({
    recipe: "eligible-canonical-cross-outlet-pairs-v2", scorer_model: SCORER_MODEL, encoder_revision: ENCODER_REVISION,
    cosine_weight: jsonFloat(knobs.same_story.cosine_weight), group_identical_titles: knobs.group_identical_titles,
    window_hours: jsonFloat(knobs.same_story_window_hours),
  }, true));
  const payload = ScorePoolSchema.parse({ ...key, version: POOL_VERSION, histogram: { stamp, edges, counts } });
  return Buffer.from(canonicalSimilarityJson({ ...payload, histogram: { ...payload.histogram, edges: edges.map(jsonFloat) } }, true));
}
