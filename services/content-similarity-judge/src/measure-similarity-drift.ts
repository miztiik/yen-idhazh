/** Compare the full score pool against comparable histograms from earlier Council runs. */
import { canonicalSimilarityJson, jsonFloat } from "./canonical-similarity-json";
import { readDiagnostic, ScoreDriftBaseline } from "./declare-similarity-diagnostics";
import { compareInvocations } from "./declare-similarity-history";
import { compareText, ScorePoolHistogram, type ScorePool } from "./declare-similarity-preparation";
import type { SimilarityThresholdRow } from "./declare-similarity-threshold-row";
import { ratioToFloat } from "@idhazh/common-contracts/story-draw/ratio";
import { accurateSum } from "./reduce-similarity-numbers";
import type { ReviewDiagnosticKnobs } from "./read-similarity-preparation-settings";
import { lookbackDays } from "./select-threshold-evidence";
import { shaText } from "./similarity-digests";

type Histogram = ScorePool["histogram"];

function baselineOf(target: Histogram, history: readonly SimilarityThresholdRow[], date: string, runId: string,
  rules: ReviewDiagnosticKnobs) {
  const first = lookbackDays(date, rules.score_baseline_lookback_days)[0]!;
  const current = { date, run_id: runId, attempt: 1 };
  const key = (row: SimilarityThresholdRow) => ({ date: row.date, run_id: row.run_id, attempt: 1 });
  const newest = new Map<string, SimilarityThresholdRow>();
  for (const row of history) {
    const held = newest.get(row.date);
    if (first <= row.date && row.date < date && compareInvocations(key(row), current) < 0
      && (held === undefined || compareInvocations(key(row), key(held)) >= 0)) newest.set(row.date, row);
  }
  const sources = [], counts = target.counts.map(() => 0n);
  for (const day of [...newest.keys()].sort((a, b) => compareText(b, a))) {
    const row = newest.get(day)!;
    if (row.score_pool_histogram === null) continue;
    const pool = readDiagnostic(row.score_pool_histogram, ScorePoolHistogram);
    if (pool.stamp !== target.stamp || pool.edges.length !== target.edges.length
      || pool.edges.some((edge, index) => edge !== target.edges[index]) || !pool.counts.some(Boolean)) continue;
    pool.counts.forEach((count, index) => { counts[index] = counts[index]! + BigInt(count); });
    sources.push({ date: day, run_id: row.run_id, histogram_sha256: shaText(row.score_pool_histogram) });
    if (sources.length === rules.score_baseline_days) break;
  }
  return { baseline: ScoreDriftBaseline.parse({ sources, required_days: rules.score_baseline_days,
    share_floor: rules.score_psi_share_floor }), counts };
}

function distances(target: Histogram, baseline: readonly bigint[], floor: number) {
  const counts = target.counts.map(BigInt);
  const total = (values: readonly bigint[]) => values.reduce((a, b) => a + b, 0n);
  const targetTotal = total(counts), baselineTotal = total(baseline);
  function shares(values: readonly bigint[], size: bigint) {
    const floored = values.map(count => Math.max(ratioToFloat(count, size), floor));
    const scale = accurateSum(floored);
    return floored.map(share => share / scale);
  }
  const targetShares = shares(counts, targetTotal), baselineShares = shares(baseline, baselineTotal);
  const score_psi = accurateSum(targetShares.map((p, i) => (p - baselineShares[i]!) * (Math.log(p) - Math.log(baselineShares[i]!))));
  let p = 0n, q = 0n;
  const gaps = counts.map((count, i) => {
    p += count;
    q += baseline[i]!;
    return Math.abs(ratioToFloat(p * baselineTotal - q * targetTotal, targetTotal * baselineTotal));
  });
  const mids = target.edges.slice(0, -1).map((edge, i) => (edge + target.edges[i + 1]!) / 2);
  return { score_psi, score_ks_distance: Math.max(...gaps),
    score_wasserstein_distance: accurateSum(gaps.slice(0, -1).map((gap, i) => gap * (mids[i + 1]! - mids[i]!))) };
}

export function driftColumns(pool: Histogram | null, history: readonly SimilarityThresholdRow[], date: string,
  runId: string, rules: ReviewDiagnosticKnobs) {
  if (pool === null) return { score_drift_status: "no_histogram" };
  const score_pool_histogram = canonicalSimilarityJson({ ...pool, edges: pool.edges.map(jsonFloat) }, false);
  if (!pool.counts.some(Boolean)) return { score_pool_histogram, score_drift_status: "empty_pool" };
  const { baseline, counts } = baselineOf(pool, history, date, runId, rules);
  const score_drift_baseline = canonicalSimilarityJson({ ...baseline, share_floor: jsonFloat(baseline.share_floor) }, false);
  if (baseline.sources.length < baseline.required_days) return { score_pool_histogram, score_drift_status: "insufficient_baseline", score_drift_baseline };
  return { score_pool_histogram, score_drift_baseline, score_drift_status: "measured", ...distances(pool, counts, baseline.share_floor) };
}
