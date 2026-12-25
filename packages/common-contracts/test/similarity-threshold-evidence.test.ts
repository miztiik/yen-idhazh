/** Measured threshold diagnostics require the exact sample, drift and calibration evidence. */
import { expect, test } from "bun:test";
import { canonicalSimilarityJson, jsonFloat } from "../src/similarity-judge/canonical-json";
import { JudgeFeedback } from "../src/similarity-judge/history";
import { DrawSamplingSchema, ScorePoolHistogram } from "../src/similarity-judge/preparation";
import { MAX_FIT_PAIRS } from "../src/similarity-judge/settings";
import { SimilarityThresholdRowSchema } from "../src/similarity-judge/threshold-row";

const fixtures = new URL("../../../tests/fixtures/contracts/", import.meta.url);
const fixture = await Bun.file(new URL(
  "story-similarity-threshold-history-row/a-night-that-held-both-thresholds.json", fixtures,
)).json();
const night = () => SimilarityThresholdRowSchema.parse(fixture);
const text = (value: unknown) => canonicalSimilarityJson(value, false);
const accepted = (changes: Record<string, unknown>) => SimilarityThresholdRowSchema.parse({ ...night(), ...changes });
const refused = (changes: Record<string, unknown>) =>
  expect(SimilarityThresholdRowSchema.safeParse({ ...night(), ...changes }).success).toBe(false);
const section = {
  bucket: "fully_dissimilar", low: -1, high: 0.7, available: 5, drawn: 4,
  yes: 1, no: 1, unclear: 0, split: 1, refused: 0,
};
const sample = (changes: Record<string, unknown> = {}) => ({
  sample_status: "measured", pairs_drawn: 4, pairs_returned: 3,
  slice_outcomes: text({ slices: [{ ...section, ...changes }] }), evaluated_cutoff: 0.87,
  sample_tp: 0, sample_fp: 0, sample_fn: 1, sample_tn: 1,
});
const histogram = (counts = [3, 5]) => ({ stamp: "b".repeat(64), edges: [-1, 0, 1], counts });
const baseline = (dates = ["2026-11-16"], required_days = 1) => text({
  sources: dates.map(date => ({ date, run_id: `${date}-1`, histogram_sha256: "a".repeat(64) })),
  required_days, share_floor: jsonFloat(1e-6),
});
const drift = () => ({
  score_drift_status: "measured", score_pool_histogram: text(histogram()),
  score_drift_baseline: baseline(), score_psi: 0, score_wasserstein_distance: 0, score_ks_distance: 0,
});

test("sample zero is a measurement, not an unavailable join", () => {
  expect(accepted(sample()).sample_fn).toBe(1);
  const zero = accepted({
    ...sample({ yes: 0, no: 0, split: 0 }), pairs_returned: 0, sample_fn: 0, sample_tn: 0,
  });
  expect(zero.pairs_returned).toBe(0);
  expect(zero.cutoff_brier_score).toBeNull();
  for (const sample_status of ["not_filed", "draw_mismatch"]) {
    expect(accepted({ sample_status }).pairs_drawn).toBeNull();
    const unavailable = accepted({ sample_status, pairs_drawn: 4 });
    expect([unavailable.pairs_returned, unavailable.slice_outcomes]).toEqual([null, null]);
    refused({ sample_status, pairs_returned: 0 });
  }
});

test("sample totals and scores require matching supporting pairs and nonoverlapping exact slices", () => {
  for (const changes of [
    { pairs_returned: 2 }, { sample_tn: 0, sample_tp: 1 }, { sample_precision: 0 },
    { pairs_drawn: true }, { sample_tp: Number.MAX_SAFE_INTEGER + 1 }, { evaluated_cutoff: NaN },
    { slice_outcomes: sample().slice_outcomes + "\n" },
    { slice_outcomes: text({ slices: [section, { ...section, low: 0.6, high: 0.8 }] }) },
  ]) refused({ ...sample(), ...changes });
  refused(sample({ article: "not a diagnostic field" }));
  refused(sample({ yes: 5 }));
});

test("saved draw intervals bind sample buckets, date, run and budget", async () => {
  const raw = await Bun.file(new URL("story-similarity-draw-sampling/partition-with-an-off-grid-floor.json", fixtures)).json();
  const draw = DrawSamplingSchema.parse(raw);
  const row = { date: draw.date, run_id: draw.run_id, draw_sampling: text(raw) };
  expect(accepted({ ...sample({ high: 0.67 }), ...row }).upper_threshold_before).not.toBe(draw.merge_floor);
  refused({ ...sample(), ...row });
  refused({ ...sample({ high: 0.67, bucket: "lower_thin" }), ...row });
  refused({ ...row, run_id: `${draw.date}-100` });
  expect(DrawSamplingSchema.safeParse({
    ...raw, slices: [{ ...raw.slices[0], high: 0.66 }, ...raw.slices.slice(1)],
  }).success).toBe(false);
  expect(DrawSamplingSchema.safeParse({ ...raw, pair_budget: 1 }).success).toBe(false);
});

test("feedback preserves frozen proposal inputs and a retry is not a second confirmation", async () => {
  const raw = await Bun.file(new URL("story-similarity-judge-feedback/frozen-upper-proposal.json", fixtures)).json();
  const feedback = JudgeFeedback.parse(raw);
  expect(feedback.upper.status).toBe("checking");
  expect(accepted({ date: "2026-11-27", run_id: "2026-11-28-101", judge_feedback: text(raw) }).judge_feedback).toBe(text(raw));
  const proposal = raw.upper.proposal;
  expect(JudgeFeedback.safeParse({
    ...raw, upper: { ...raw.upper, proposal: { ...proposal, evidence_sha256: null } },
  }).success).toBe(false);
  expect(JudgeFeedback.safeParse({
    ...raw, upper: { ...raw.upper, status: "recommend", proposal: {
      ...proposal, confirmation_attempts: [{ ...proposal.proposal_attempt, attempt: 3 }],
    } },
  }).success).toBe(false);
});

test("zero drift distances require a nonempty histogram and enough distinct earlier digest dates", () => {
  expect(accepted({ score_drift_status: "no_histogram" }).score_pool_histogram).toBeNull();
  expect(accepted({ score_drift_status: "empty_pool", score_pool_histogram: text(histogram([0, 0])) }).score_psi).toBeNull();
  expect(accepted(drift()).score_psi).toBe(0);
  for (const changes of [
    { score_ks_distance: null }, { score_drift_baseline: baseline([]) },
    { score_drift_baseline: baseline(["2026-11-16", "2026-11-16"], 2) },
    { score_drift_baseline: baseline(["2026-11-17"]) },
    { score_pool_histogram: text(histogram([0, 0])) }, { score_wasserstein_distance: 2.1 },
  ]) refused({ ...drift(), ...changes });
  expect(ScorePoolHistogram.parse(histogram()).counts).toEqual([3, 5]);
  expect(ScorePoolHistogram.safeParse(histogram([3])).success).toBe(false);
  expect(ScorePoolHistogram.safeParse({ ...histogram(), edges: [-1, -1, 1] }).success).toBe(false);
});

test("upper fit records exact, sorted, unique and bounded curve membership", () => {
  const fit = {
    meaning_stamp: { judge_model: "test-judge", prompt_digest: "1".repeat(64), grammar_digest: "2".repeat(64),
      scorer_model: "test-scorer", cosine_weight: 1, judge_policy_version: "2026-11-05" },
    judge_temperature: 0, pair_keys: ["a".repeat(64), "b".repeat(64)], low: 0.8, high: 0.8, yes: 1,
  };
  const upper_fit_evidence = text(fit);
  expect(accepted({ upper_usable_pairs_used: 2, upper_fit_evidence }).upper_fit_evidence).toBe(upper_fit_evidence);
  refused({ upper_fit_evidence });
  for (const pair_keys of [
    ["a".repeat(64), "a".repeat(64)],
    Array.from({ length: MAX_FIT_PAIRS + 1 }, (_, index) => index.toString(16).padStart(64, "0")),
  ]) refused({ upper_fit_evidence: text({ ...fit, pair_keys }) });
});

test("probability keeps an earlier reference without inventing scores over no eligible pairs", () => {
  const reference = {
    source_date: "2026-11-16", source_run_id: "2026-11-17-1", fit_sha256: "a".repeat(64),
    pairs: 0, yes: 0, bins: 10,
  };
  const noPairs = { judge_probability_status: "no_eligible_pairs", judge_probability_evidence: text(reference) };
  expect(accepted({ judge_probability_status: "no_reference_fit" }).judge_probability_evidence).toBeNull();
  expect(accepted(noPairs).judge_probability_evidence).toBe(text(reference));
  refused({ ...noPairs, judge_probability_ece: 0 });
  refused({ ...noPairs, judge_probability_status: "measured" });
  const scores = {
    judge_probability_status: "measured", judge_probability_brier_score: 0.2,
    judge_probability_baseline_brier_score: 0.25, judge_probability_ece: 0.1,
  };
  expect(accepted({ ...scores, judge_probability_evidence: text({ ...reference, pairs: 2, yes: 1 }) })
    .judge_probability_ece).toBe(0.1);
  refused({ ...noPairs, judge_probability_evidence: text({ ...reference, source_date: "2026-11-18" }) });
});

test("canary kappa requires complete agreeing expectations and a nonzero chance denominator", () => {
  const canary_expectations = '{"different-1":"NO","same-1":"YES"}';
  expect(accepted({ canary_expectations, canary_kappa_pairs: 2, canary_kappa: 1 }).canary_kappa).toBe(1);
  const missing = { canary_expectations: '{"different-1":"NO","same-1":"YES","unreturned-1":"UNCLEAR"}',
    canary_kappa_pairs: 2 };
  expect(accepted(missing).canary_kappa).toBeNull();
  refused({ ...missing, canary_kappa_pairs: 3 });
  refused({ ...missing, canary_kappa: 1 });
  refused({ canary_expectations: '{"same-1":"YES"}', canary_kappa_pairs: 1, canary_kappa: 1 });
});
