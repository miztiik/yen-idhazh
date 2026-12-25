/** Measure outcomes, cutoffs and ranked scores only from this attempt's exact filed batch. */
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { z } from "zod";
import { canonicalSimilarityJson, jsonFloat } from "./canonical-similarity-json";
import { DecisionStrataOutcomes, SliceOutcomes } from "./declare-similarity-diagnostics";
import type { SimilarityPairRow } from "./declare-similarity-pair-row";
import {
  bisectRight,
  compareText,
  JUDGE_DECISION_STRATA,
  type DrawSampling,
  type DrawSliceStratum,
  type DrawStratumSummary,
  type JudgeDecisionStratum,
} from "./declare-similarity-preparation";
import { DrawMismatch, drawSliceCounts, indexPairs, matchedReturns, sliceKey } from "./match-similarity-returns";
import { accurateSum } from "./reduce-similarity-numbers";

type Columns = Record<string, string | number | null>;
type Binary = { score: number; yes: boolean };
const ratio = (numerator: number, denominator: number) => denominator ? numerator / denominator : null;
// The recall target defines the named diagnostic column, not an operator setting.
const RECALL_TARGET = [9, 10] as const;

export type PreparedStrataEvidence = {
  decision_strata: readonly DrawStratumSummary[];
  slice_strata: readonly DrawSliceStratum[] | null;
};

export function sampleColumns(draw: readonly SimilarityPairRow[], filed: readonly SimilarityPairRow[] | null,
  date: string, runId: string, cutoff: number, upperCutoff: number,
  sampling?: DrawSampling, strataEvidence?: PreparedStrataEvidence): Columns {
  const known: Columns = {};
  try {
    const drawn = indexPairs(draw, date, runId, "draw");
    const shapes = drawSliceCounts(drawn.values());
    known.pairs_drawn = drawn.size;
    if (filed === null) return { ...known, sample_status: "not_filed" };
    const binary: Binary[] = [];
    const counts = new Map<string, Record<"yes" | "no" | "unclear" | "refused" | "split", number>>();
    const empty = () => ({ yes: 0, no: 0, unclear: 0, refused: 0, split: 0 });
    const matched: SimilarityPairRow[] = [];
    for (const { row } of matchedReturns(drawn, filed, date, runId)) {
      matched.push(row);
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
      ...stratumColumns(draw, matched, sampling, strataEvidence),
    };
  } catch (error) {
    if (!(error instanceof DrawMismatch || error instanceof z.ZodError)) throw error;
    const sample_status = filed === null ? "not_filed" : "draw_mismatch";
    writeEventLine({ stage: "review-thresholds", date, run_id: runId, sample_status,
      reason: error instanceof DrawMismatch ? error.message : "invalid_slice_outcomes" });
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

const MERGED_STRATA: readonly JudgeDecisionStratum[] = [
  "accepted_merge",
  "title_relaxed_merge",
  "same_outlet_fold",
  "headline_override",
];
const REJECTED_CANDIDATE_STRATA: readonly JudgeDecisionStratum[] = [
  "anchor_vetoed",
  "near_floor_rejected",
];

export function stratumColumns(
  draw: readonly SimilarityPairRow[],
  matched: readonly SimilarityPairRow[],
  sampling?: DrawSampling,
  strataEvidence?: PreparedStrataEvidence,
): Columns {
  const hasStrata = Boolean(strataEvidence?.decision_strata) || draw.some(row => row.decision_stratum !== null);
  if (!hasStrata) {
    return {
      decision_strata_outcomes: null,
      estimated_false_merge_rate: null,
      estimated_missed_merge_rate: null,
    };
  }

  const eligibleByStratum = new Map<JudgeDecisionStratum, number>(
    JUDGE_DECISION_STRATA.map(stratum => [stratum, 0]),
  );
  const sampledByStratum = new Map<JudgeDecisionStratum, number>(
    JUDGE_DECISION_STRATA.map(stratum => [stratum, 0]),
  );
  if (strataEvidence?.decision_strata) {
    for (const entry of strataEvidence.decision_strata) {
      eligibleByStratum.set(entry.stratum, entry.eligible_count);
      sampledByStratum.set(entry.stratum, entry.sampled_count);
    }
  } else {
    for (const row of draw) {
      if (row.decision_stratum === null) continue;
      eligibleByStratum.set(row.decision_stratum, row.stratum_eligible_count ?? 0);
      sampledByStratum.set(row.decision_stratum, row.stratum_sampled_count ?? 0);
    }
  }

  const edges = sampling?.slices.map(slice => slice.low) ?? [];
  const findSliceIndex = (score: number) =>
    edges.length === 0 ? 0 : Math.max(0, bisectRight(edges, score) - 1);

  // Cell-level population N[i, s] from strataEvidence.slice_strata, falling back to stratum-level if omitted.
  const cellEligible = new Map<string, number>();
  if (strataEvidence?.slice_strata) {
    for (const cell of strataEvidence.slice_strata) {
      cellEligible.set(`${cell.slice_index}\0${cell.stratum}`, cell.eligible_count);
    }
  } else {
    // Fallback: partition stratum eligible count proportionally across drawn slices of that stratum.
    const drawnCellCounts = new Map<string, number>();
    for (const row of draw) {
      if (row.decision_stratum === null) continue;
      const cellKey = `${findSliceIndex(row.similarity_score)}\0${row.decision_stratum}`;
      drawnCellCounts.set(cellKey, (drawnCellCounts.get(cellKey) ?? 0) + 1);
    }
    for (const [cellKey, count] of drawnCellCounts) {
      const stratum = cellKey.split("\0")[1]! as JudgeDecisionStratum;
      const totalSampled = sampledByStratum.get(stratum) || count;
      const totalEligible = eligibleByStratum.get(stratum) || count;
      cellEligible.set(cellKey, Math.max(count, Math.round((totalEligible * count) / totalSampled)));
    }
  }

  const stratumTallies = new Map<JudgeDecisionStratum, {
    yes: number; no: number; unclear: number; split: number; refused: number;
  }>(JUDGE_DECISION_STRATA.map(s => [s, { yes: 0, no: 0, unclear: 0, split: 0, refused: 0 }]));
  const cellBinary = new Map<string, { yes: number; no: number }>();

  for (const row of matched) {
    const stratum = row.decision_stratum;
    if (stratum === null) continue;
    const tally = stratumTallies.get(stratum)!;
    const outcome = row.verdict === null || row.verdict_swapped === null
      ? "refused"
      : row.verdict !== row.verdict_swapped
        ? "split"
        : row.verdict === "YES"
          ? "yes"
          : row.verdict === "NO"
            ? "no"
            : "unclear";
    tally[outcome]++;
    if (outcome === "yes" || outcome === "no") {
      const cellKey = `${findSliceIndex(row.similarity_score)}\0${stratum}`;
      const bin = cellBinary.get(cellKey) ?? { yes: 0, no: 0 };
      bin[outcome]++;
      cellBinary.set(cellKey, bin);
    }
  }

  // Hajek-stabilized Horvitz-Thompson cell-exact stratum totals: Y_hat[s] + F_hat[s] == N[s].
  const yHatByStratum = new Map<JudgeDecisionStratum, number | null>();
  const fHatByStratum = new Map<JudgeDecisionStratum, number | null>();

  for (const stratum of JUDGE_DECISION_STRATA) {
    const nTotal = eligibleByStratum.get(stratum)!;
    if (nTotal === 0) {
      yHatByStratum.set(stratum, null);
      fHatByStratum.set(stratum, null);
      continue;
    }
    let nCov = 0;
    const yTerms: number[] = [];
    const fTerms: number[] = [];
    for (const [cellKey, nCell] of cellEligible) {
      if (!cellKey.endsWith(`\0${stratum}`)) continue;
      const bin = cellBinary.get(cellKey);
      const mCell = bin ? bin.yes + bin.no : 0;
      if (mCell <= 0) continue;
      nCov += nCell;
      yTerms.push(nCell * (bin!.yes / mCell));
      fTerms.push(nCell * (bin!.no / mCell));
    }
    if (nCov <= 0) {
      yHatByStratum.set(stratum, null);
      fHatByStratum.set(stratum, null);
    } else {
      const scale = nTotal / nCov;
      yHatByStratum.set(stratum, scale * accurateSum(yTerms));
      fHatByStratum.set(stratum, scale * accurateSum(fTerms));
    }
  }

  let tpMerged = 0;
  let fpMerged = 0;
  let hasMergedObs = false;
  for (const stratum of MERGED_STRATA) {
    const yHat = yHatByStratum.get(stratum);
    const fHat = fHatByStratum.get(stratum);
    if (yHat !== null && yHat !== undefined && fHat !== null && fHat !== undefined) {
      tpMerged += yHat;
      fpMerged += fHat;
      hasMergedObs = true;
    }
  }

  let fnCand = 0;
  let nCandTotal = 0;
  let mCandBinary = 0;
  for (const stratum of REJECTED_CANDIDATE_STRATA) {
    nCandTotal += eligibleByStratum.get(stratum)!;
    const tally = stratumTallies.get(stratum)!;
    mCandBinary += tally.yes + tally.no;
    const yHat = yHatByStratum.get(stratum);
    if (yHat !== null && yHat !== undefined) fnCand += yHat;
  }

  const clampShare = (v: number) => Math.max(0, Math.min(1, v));
  const estimated_false_merge_rate = !hasMergedObs || tpMerged + fpMerged <= 0
    ? null
    : clampShare(fpMerged / (tpMerged + fpMerged));

  let estimated_missed_merge_rate: number | null;
  if (nCandTotal > 0 && mCandBinary === 0) {
    estimated_missed_merge_rate = null;
  } else if (nCandTotal === 0 && tpMerged > 0) {
    estimated_missed_merge_rate = 0;
  } else if (tpMerged + fnCand <= 0) {
    estimated_missed_merge_rate = null;
  } else {
    estimated_missed_merge_rate = clampShare(fnCand / (tpMerged + fnCand));
  }

  const strata = JUDGE_DECISION_STRATA.map(stratum => {
    const eligible = eligibleByStratum.get(stratum)!;
    const sampled = sampledByStratum.get(stratum)!;
    const tally = stratumTallies.get(stratum)!;
    const completed = tally.yes + tally.no + tally.unclear + tally.split + tally.refused;
    const agreed = tally.yes + tally.no + tally.unclear;
    const yHat = yHatByStratum.get(stratum) ?? null;
    return {
      stratum,
      eligible_count: eligible,
      sampled_count: sampled,
      sampling_probability: eligible === 0 ? 0 : sampled / eligible,
      completed_count: completed,
      agreed_count: agreed,
      yes: tally.yes,
      no: tally.no,
      unclear: tally.unclear,
      split: tally.split,
      refused: tally.refused,
      estimated_yes_rate: yHat === null || eligible === 0 ? null : clampShare(yHat / eligible),
    };
  });
  const parsedOutcomes = DecisionStrataOutcomes.parse({ strata });

  return {
    decision_strata_outcomes: canonicalSimilarityJson({
      strata: parsedOutcomes.strata.map(entry => ({
        ...entry,
        sampling_probability: jsonFloat(entry.sampling_probability),
        estimated_yes_rate: entry.estimated_yes_rate === null ? null : jsonFloat(entry.estimated_yes_rate),
      })),
    }, false),
    estimated_false_merge_rate,
    estimated_missed_merge_rate,
  };
}
