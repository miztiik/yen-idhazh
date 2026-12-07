/** Measure outcomes, cutoffs and ranked scores only from this attempt's exact filed batch. */
import { z } from "zod";
import { canonicalSimilarityJson, jsonFloat } from "./canonical-similarity-json";
import { SliceOutcomes } from "./declare-similarity-diagnostics";
import type { SimilarityPairRow } from "./declare-similarity-pair-row";
import { compareText } from "./declare-similarity-preparation";
import { DrawMismatch, drawSliceCounts, indexPairs, matchedReturns, sliceKey } from "./match-similarity-returns";
import { accurateSum } from "./reduce-similarity-numbers";

type Columns = Record<string, string | number | null>;
type Binary = { score: number; yes: boolean };
const ratio = (numerator: number, denominator: number) => denominator ? numerator / denominator : null;
// The recall target defines the named diagnostic column, not an operator setting.
const RECALL_TARGET = [9, 10] as const;

export function sampleColumns(draw: readonly SimilarityPairRow[], filed: readonly SimilarityPairRow[] | null,
  date: string, runId: string, cutoff: number, upperCutoff: number): Columns {
  const known: Columns = {};
  try {
    const drawn = indexPairs(draw, date, runId, "draw");
    const shapes = drawSliceCounts(drawn.values());
    known.pairs_drawn = drawn.size;
    if (filed === null) return { ...known, sample_status: "not_filed" };
    const binary: Binary[] = [];
    const counts = new Map<string, Record<"yes" | "no" | "unclear" | "refused" | "split", number>>();
    const empty = () => ({ yes: 0, no: 0, unclear: 0, refused: 0, split: 0 });
    for (const { row } of matchedReturns(drawn, filed, date, runId)) {
      const key = sliceKey(row);
      const outcome = row.verdict === null || row.verdict_swapped === null ? "refused"
        : row.verdict !== row.verdict_swapped ? "split" : row.verdict === "YES" ? "yes" : row.verdict === "NO" ? "no" : "unclear";
      const total = counts.get(key) ?? empty();
      total[outcome]++;
      counts.set(key, total);
      if (outcome === "yes" || outcome === "no") binary.push({ score: row.similarity_score, yes: outcome === "yes" });
    }
    const slices = [...shapes.values()].map(({ row }) => ({
      bucket: row.bucket, low: row.slice_low, high: row.slice_high, available: row.slice_pairs_available,
      drawn: row.slice_pairs_judged, ...(counts.get(sliceKey(row)) ?? empty()),
    })).sort((a, b) => a.low - b.low || a.high - b.high || compareText(a.bucket, b.bucket));
    const evidence = SliceOutcomes.parse({ slices });
    return {
      ...known, sample_status: "measured", pairs_returned: filed.length,
      slice_outcomes: canonicalSimilarityJson({
        slices: evidence.slices.map(section => ({ ...section, low: jsonFloat(section.low), high: jsonFloat(section.high) })),
      }, false),
      ...cutoffColumns(binary, cutoff, upperCutoff),
    };
  } catch (error) {
    if (!(error instanceof DrawMismatch || error instanceof z.ZodError)) throw error;
    const sample_status = filed === null ? "not_filed" : "draw_mismatch";
    console.warn(JSON.stringify({ stage: "review-thresholds", date, run_id: runId, sample_status,
      reason: error instanceof DrawMismatch ? error.message : "invalid_slice_outcomes" }));
    return { ...known, sample_status };
  }
}

function confusion(pairs: readonly Binary[], cutoff: number) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const { score, yes } of pairs) {
    if (score >= cutoff) { tp += Number(yes); fp += Number(!yes); }
    else { fn += Number(yes); tn += Number(!yes); }
  }
  return { tp, fp, fn, tn };
}
function cutoffColumns(pairs: readonly Binary[], cutoff: number, upperCutoff: number): Columns {
  const { tp, fp, fn, tn } = confusion(pairs, cutoff);
  const upper = confusion(pairs, upperCutoff);
  const support = upper.tp + upper.fp;
  return {
    evaluated_cutoff: cutoff, sample_tp: tp, sample_fp: fp, sample_fn: fn, sample_tn: tn,
    sample_precision: ratio(tp, tp + fp), sample_recall: ratio(tp, tp + fn), cutoff_brier_score: ratio(fp + fn, pairs.length),
    upper_cutoff_sample_size: support, upper_cutoff_false_match_share: ratio(upper.fp, support),
    upper_cutoff_brier_score: ratio(upper.fp + upper.fn, pairs.length),
    sample_f0_5: ratio(5 * tp, 5 * tp + 4 * fp + fn),
    ...rankingColumns(pairs, tp + fn),
  };
}
function rankingColumns(pairs: readonly Binary[], positives: number): Columns {
  if (!positives) return {};
  const ordered = new Map<number, { pairs: number; yes: number }>();
  for (const pair of [...pairs].sort((a, b) => b.score - a.score)) {
    const tied = ordered.get(pair.score) ?? { pairs: 0, yes: 0 };
    tied.pairs++;
    tied.yes += Number(pair.yes);
    ordered.set(pair.score, tied);
  }
  let tp = 0, predicted = 0;
  const terms = [], atRecall: Columns = {};
  for (const [score, tied] of ordered) {
    predicted += tied.pairs;
    tp += tied.yes;
    const precision = tp / predicted;
    terms.push(tied.yes * precision);
    if (atRecall.sample_precision_at_recall_90 === undefined && tp * RECALL_TARGET[1] >= RECALL_TARGET[0] * positives) {
      atRecall.sample_precision_at_recall_90 = precision;
      atRecall.sample_recall_90_cutoff = score;
      atRecall.sample_recall_at_recall_90_cutoff = tp / positives;
    }
  }
  return { sample_average_precision: accurateSum(terms) / positives, ...atRecall };
}
