/** Run pair filing before threshold review without discovering artifacts or writing a ledger. */
import { resolve } from "node:path";
import { recordEventLine, writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { PreparedWorkRefused } from "@idhazh/serve-pipeline-apis/council-files";
import { buildSimilarityThresholdRow } from "./build-similarity-threshold-row";
import { canonicalSimilarityJson } from "./canonical-similarity-json";
import { THRESHOLD_LEDGER } from "./declare-similarity-history";
import type { DrawSampling } from "./declare-similarity-preparation";
import type { SimilaritySettlementInput, SimilaritySettlementReader } from "./declare-similarity-settlement";
import { SimilarityThresholdRowContract, SimilarityThresholdRowSchema } from "./declare-similarity-threshold-row";
import type { PreparedTreeCases } from "./declare-tree-judge-files";
import { fileSimilarityPairs } from "./file-similarity-pairs";
import { isRecipeScorer } from "./identify-similarity-score";
import { driftColumns } from "./measure-similarity-drift";
import { probabilityColumns } from "./measure-similarity-probability";
import { sampleColumns } from "./measure-similarity-sample";
import { readClusterDrawKnobs } from "./read-cluster-draw-plan";
import { similaritySlots } from "./read-prepared-pairs";
import { CANARY_FILE, JUDGE_FILE, readSimilarityReviewSettings } from "./read-similarity-preparation-settings";
import { readReviewHistory, similarityInputDays } from "./read-similarity-review-history";
import { readSimilaritySettlementDraw } from "./read-similarity-settlement-draw";
import { canaryColumns } from "./reduce-similarity-night";
import { settleSimilarityFeedback } from "./settle-similarity-feedback";
import { settleTreeVerdicts } from "./settle-tree-verdicts";
import { formatDrawSamplingForJson } from "./write-similarity-preparation-bytes";

export type {
  SimilarityInputDays, SimilaritySettlementInput, SimilaritySettlementLedger, SimilaritySettlementReader,
} from "./declare-similarity-settlement";
export { SimilarityPairRowContract } from "./declare-similarity-pair-row";
export { SimilarityThresholdRowContract } from "./declare-similarity-threshold-row";

const PRODUCER = "stages.review_thresholds";
const samplingText = (draw: DrawSampling) => canonicalSimilarityJson(formatDrawSamplingForJson(draw), false);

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
      const { judge } = settings;
      if (scorer !== undefined && isRecipeScorer(scorer)) {
        const recipeDraw = await readClusterDrawKnobs(config);
        if (sampling === undefined || sampling.pair_budget !== recipeDraw.pair_budget || sampling.half_width !== recipeDraw.thin_band_half_width) {
          throw new Error("Recipe-scoped settlement requires the prepared recipe's draw settings");
        }
      }
      const { filed, persisted, readings } = await fileSimilarityPairs(input, draw, sampling);
      const treeFiled = await fileTree(input, prepared.treeCases);
      const history = await readReviewHistory(readLedger, { date, run_id: runId, attempt }, judge, filed,
        sampling !== undefined, scorer ?? filed?.[0]?.scorer_model);
      const canaries = await settings.readCanaries();
      const versions = canonicalSimilarityJson({ [JUDGE_FILE]: judge.version, [CANARY_FILE]: canaries.version }, false);
      const base = buildSimilarityThresholdRow({
        date, runId, window: history.window, history: history.fitHistory, draw, readings, shards: cell.shards,
        config: judge, versions, ...(sampling === undefined ? {} : { sampling }),
      });
      if (base === null) return { outcome: persisted || treeFiled ? "completed" : "nothing_to_do" };
      const reviewed = SimilarityThresholdRowSchema.parse({
        ...base,
        draw_sampling: sampling === undefined ? null : samplingText(sampling),
        judge_feedback: sampling === undefined ? null : await settleSimilarityFeedback(readLedger, history, sampling, base, filed, judge),
        ...sampleColumns(
          draw, filed, date, runId, judge.diagnostics.cutoff, base.upper_threshold_before,
          sampling, prepared.readStrata(),
        ),
        ...canaryColumns(canaries.pairs, base.canary_answers),
        ...driftColumns(prepared.readHistogram(), history.history, date, runId, judge.diagnostics),
        ...probabilityColumns(filed, history.history, date, runId, judge.draw.thresholds_lookback_days, judge.diagnostics.probability_bins),
      });
      const saved = await save(THRESHOLD_LEDGER, SimilarityThresholdRowContract, [reviewed], PRODUCER);
      process.stdout.write(`${recordEventLine({
        stage: "review-thresholds", date, run_id: runId, filed: saved,
        lower: reviewed.lower_threshold_after, upper: reviewed.upper_threshold_after,
        lower_held_because: reviewed.lower_held_because, upper_held_because: reviewed.upper_held_because,
        lower_move_limited_by: reviewed.lower_move_limited_by, upper_move_limited_by: reviewed.upper_move_limited_by,
        runners_reported: reviewed.runners_reported, runners_expected: reviewed.runners_expected,
        pairs_dealt: reviewed.pairs_dealt, pairs_valid: reviewed.pairs_valid, pairs_agreed: reviewed.pairs_agreed,
        score_drift_status: reviewed.score_drift_status, judge_probability_status: reviewed.judge_probability_status,
      })}\n`);
      return { outcome: persisted || saved || treeFiled ? "completed" : "nothing_to_do" };
    },
  };

  /** Tree verdicts never cost the night its threshold review; only a refused ledger write stops the settlement. */
  async function fileTree(input: SimilaritySettlementInput, tree: PreparedTreeCases | undefined) {
    if (tree === undefined) return false;
    const { cell, trial } = input;
    const files = input.shards.flatMap(({ cell: owner, files: returned }) => {
      const bytes = returned.get(similaritySlots(owner, trial).tree_verdict);
      return bytes === undefined ? [] : [{ shard: owner.shard, bytes }];
    });
    if (files.length === 0) return false;
    try {
      return await settleTreeVerdicts({ configRoot: config, cell, prepared: tree, files, save: input.save });
    } catch (error) {
      if (error instanceof PreparedWorkRefused) throw error;
      writeEventLine({ event: "tree_verdicts_not_filed", date: cell.date,
        error: error instanceof Error ? error.name : "unknown" });
      return false;
    }
  }
}
