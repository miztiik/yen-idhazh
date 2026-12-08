/** Run pair filing before threshold review without discovering artifacts or writing a ledger. */
import { resolve } from "node:path";
import { buildSimilarityThresholdRow } from "./build-similarity-threshold-row";
import { canonicalSimilarityJson, jsonFloat } from "./canonical-similarity-json";
import { THRESHOLD_LEDGER } from "./declare-similarity-history";
import type { DrawSampling } from "./declare-similarity-preparation";
import type { SimilaritySettlementInput, SimilaritySettlementReader } from "./declare-similarity-settlement";
import { SimilarityThresholdRowContract, SimilarityThresholdRowSchema } from "./declare-similarity-threshold-row";
import { fileSimilarityPairs } from "./file-similarity-pairs";
import { isRecipeScorer } from "./identify-similarity-score";
import { driftColumns } from "./measure-similarity-drift";
import { probabilityColumns } from "./measure-similarity-probability";
import { sampleColumns } from "./measure-similarity-sample";
import { readClusterDrawKnobs } from "./read-cluster-draw-plan";
import { CANARY_FILE, JUDGE_FILE, readSimilarityReviewSettings } from "./read-similarity-preparation-settings";
import { readReviewHistory, similarityInputDays } from "./read-similarity-review-history";
import { readSimilaritySettlementDraw } from "./read-similarity-settlement-draw";
import { canaryColumns } from "./reduce-similarity-night";
import { mergeFloorSupport } from "./select-threshold-evidence";
import { settleSimilarityFeedback } from "./settle-similarity-feedback";

export type {
  SimilarityInputDays, SimilaritySettlementInput, SimilaritySettlementLedger, SimilaritySettlementReader,
} from "./declare-similarity-settlement";
export { SimilarityPairRowContract } from "./declare-similarity-pair-row";
export { SimilarityThresholdRowContract } from "./declare-similarity-threshold-row";

const PRODUCER = "stages.review_thresholds";
const samplingText = (draw: DrawSampling) => canonicalSimilarityJson({
  ...draw, lower_threshold: jsonFloat(draw.lower_threshold), lower_anchor: jsonFloat(draw.lower_anchor),
  merge_floor: jsonFloat(draw.merge_floor), half_width: jsonFloat(draw.half_width),
  slices: draw.slices.map(slice => ({ ...slice, low: jsonFloat(slice.low), high: jsonFloat(slice.high) })),
}, false);

export async function loadSimilaritySettlement({ root, configRoot, readLedger }: {
  root: string; configRoot: string; readLedger: SimilaritySettlementReader;
}) {
  const config = resolve(root, configRoot);
  const settings = await readSimilarityReviewSettings(config);
  return {
    inputDays: (date: string) => similarityInputDays(date, settings.judge),
    async settle(input: SimilaritySettlementInput): Promise<{ outcome: "completed" | "nothing_to_do" }> {
      const { cell, save } = input;
      const { date, run_id: runId, attempt } = cell;
      const prepared = await readSimilaritySettlementDraw(root, input), { sampling, draw } = prepared;
      const scorer = draw[0]?.scorer_model;
      let { judge } = settings;
      if (scorer !== undefined && isRecipeScorer(scorer)) {
        const recipeDraw = await readClusterDrawKnobs(config);
        if (sampling === undefined || sampling.pair_budget !== recipeDraw.pair_budget || sampling.half_width !== recipeDraw.thin_band_half_width) {
          throw new Error("Recipe-scoped settlement requires the prepared recipe's draw settings");
        }
        judge = { ...judge, draw: { ...recipeDraw, thresholds_lookback_days: judge.draw.thresholds_lookback_days } };
      }
      const { filed, persisted, readings } = await fileSimilarityPairs(input, draw, sampling);
      const history = await readReviewHistory(readLedger, { date, run_id: runId, attempt }, judge, filed,
        sampling !== undefined, scorer ?? filed?.[0]?.scorer_model);
      const canaries = await settings.readCanaries();
      const versions = canonicalSimilarityJson({ [JUDGE_FILE]: judge.version, [CANARY_FILE]: canaries.version }, false);
      const base = buildSimilarityThresholdRow({
        date, runId, window: history.window, history: history.fitHistory, draw, readings, shards: cell.shards,
        config: judge, versions, ...(sampling === undefined ? {} : { sampling }),
      });
      if (base === null) return { outcome: persisted ? "completed" : "nothing_to_do" };
      const reviewed = SimilarityThresholdRowSchema.parse({
        ...base,
        draw_sampling: sampling === undefined ? null : samplingText(sampling),
        merge_floor_support: sampling === undefined ? null : mergeFloorSupport(history.window, filed, date, sampling.merge_floor, judge.thresholds),
        judge_feedback: sampling === undefined ? null : await settleSimilarityFeedback(readLedger, history, sampling, base, filed, judge),
        ...sampleColumns(draw, filed, date, runId, judge.diagnostics.cutoff, base.upper_threshold_before),
        ...canaryColumns(canaries.pairs, base.canary_answers),
        ...driftColumns(prepared.readHistogram(), history.history, date, runId, judge.diagnostics),
        ...probabilityColumns(filed, history.history, date, runId, judge.draw.thresholds_lookback_days, judge.diagnostics.probability_bins),
      });
      const saved = await save(THRESHOLD_LEDGER, SimilarityThresholdRowContract, [reviewed], PRODUCER);
      console.info(JSON.stringify({
        stage: "review-thresholds", date, run_id: runId, filed: saved,
        lower: reviewed.lower_threshold_after, upper: reviewed.upper_threshold_after,
        lower_held_because: reviewed.lower_held_because, upper_held_because: reviewed.upper_held_because,
        lower_move_limited_by: reviewed.lower_move_limited_by, upper_move_limited_by: reviewed.upper_move_limited_by,
        runners_reported: reviewed.runners_reported, runners_expected: reviewed.runners_expected,
        pairs_dealt: reviewed.pairs_dealt, pairs_valid: reviewed.pairs_valid, pairs_agreed: reviewed.pairs_agreed,
        score_drift_status: reviewed.score_drift_status, judge_probability_status: reviewed.judge_probability_status,
      }));
      return { outcome: persisted || saved ? "completed" : "nothing_to_do" };
    },
  };
}
