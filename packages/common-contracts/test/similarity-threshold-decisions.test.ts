/** Threshold decisions must close over their curve, evidence window and reported runners. */
import { expect, test } from "bun:test";
import { SimilarityThresholdRowSchema } from "../src/similarity-judge/threshold-row";

const fixture = await Bun.file(new URL(
  "../../../tests/fixtures/contracts/story-similarity-threshold-history-row/a-night-that-held-both-thresholds.json",
  import.meta.url,
)).json();
const night = () => SimilarityThresholdRowSchema.parse(fixture);
const accepted = (changes: Record<string, unknown>) => SimilarityThresholdRowSchema.parse({ ...night(), ...changes });
const refused = (changes: Record<string, unknown>) =>
  expect(SimilarityThresholdRowSchema.safeParse({ ...night(), ...changes }).success).toBe(false);
const on = (side: string, changes: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(changes).map(([key, value]) => [`${side}_${key}`, value]));
const noFit = (side: string) => on(side, {
  nights_used: 0, usable_pairs_used: 0, window_first_date: null,
  curve_intercept: null, curve_steepness: null, estimate: null, gap: null,
  nights_beyond_ignore_range: 0, held_because: "not_enough_evidence", move_limited_by: "none",
});

for (const side of ["lower", "upper"] as const) {
  test(`${side} holds cannot move; moves need a step or an explicit limiting bound`, () => {
    const before = night()[`${side}_threshold_before`];
    const sign = side === "lower" ? 1 : -1;
    refused(on(side, { threshold_after: before + 0.01 }));
    refused(on(side, { move_limited_by: "widening_step" }));
    const move = on(side, {
      estimate: before + sign * 0.0135, gap: sign * 0.0135, nights_beyond_ignore_range: 2,
      held_because: "none", move_limited_by: "narrowing_step", threshold_after: before + sign * 0.005,
    });
    expect(accepted(move)[`${side}_threshold_after`]).not.toBe(before);
    expect(accepted({ ...move, ...on(side, { move_limited_by: "lowest_allowed", threshold_after: before }) })
      [`${side}_threshold_after`]).toBe(before);
    refused({ ...move, ...on(side, { move_limited_by: "none", threshold_after: before }) });
  });

  test(`${side} curve cells are complete, positive and consistent with the recorded gap`, () => {
    for (const changes of [
      { gap: 0.02 }, { curve_intercept: null }, { curve_steepness: 0 },
      { curve_steepness: -3 }, { held_because: "fit_failed" },
    ]) refused(on(side, changes));
    const noCurve = on(side, {
      curve_intercept: null, curve_steepness: null, estimate: null, gap: null, nights_beyond_ignore_range: 0,
    });
    refused(noCurve);
    for (const held_because of ["not_enough_evidence", "fit_failed"]) {
      expect(accepted({ ...noCurve, ...on(side, { held_because }) })[`${side}_estimate`]).toBeNull();
    }
    expect(accepted(on(side, { held_because: "not_enough_evidence" }))[`${side}_estimate`]).not.toBeNull();
  });

  test(`${side} evidence names its first date exactly when pairs or nights were read`, () => {
    refused(on(side, { window_first_date: null }));
    refused(on(side, { nights_used: 0, usable_pairs_used: 0 }));
    expect(accepted(noFit(side))[`${side}_window_first_date`]).toBeNull();
  });
}

test("ignore-range night counts and lower/upper ordering cannot contradict the decision", () => {
  for (const changes of [
    on("lower", { nights_beyond_ignore_range: 1 }), on("upper", { nights_beyond_ignore_range: 0 }),
    { ...noFit("lower"), ...on("lower", { nights_beyond_ignore_range: 2 }) },
    { lower_share_level: 0.9, upper_share_level: 0.05 },
    on("upper", { threshold_before: 0.7, threshold_after: 0.7, estimate: 0.6895 }),
  ]) refused(changes);
});

test("runner counts and rates close even when one runner is missing or nothing was judged", () => {
  for (const changes of [
    { pairs_dealt: 151 }, { pairs_agreed: 148 }, { runners_reported: 6 },
    { disagreement_rate: 0.5 }, { unclear_rate: null },
  ]) refused(changes);
  const missing = accepted({
    runners_reported: 4, pairs_dealt: 120, pairs_valid: 118, pairs_agreed: 111,
    pairs_refused: 2, disagreement_rate: 7 / 118,
  });
  expect([missing.runners_expected, missing.runners_reported]).toEqual([5, 4]);
  const empty = accepted({
    judge_model: null, judge_policy_version: null, runners_reported: 0,
    pairs_dealt: 0, pairs_valid: 0, pairs_agreed: 0, pairs_unreadable: 0, pairs_refused: 0,
    pairs_abandoned: 0, disagreement_rate: null, unclear_rate: null, canary_answers: null,
    ...noFit("lower"), ...noFit("upper"),
  });
  expect(empty.pairs_dealt).toBe(0);
  expect(empty.judge_model).toBeNull();
});

test("canary answers retain exactly six typed cells and name an expected runner", () => {
  for (const canary_answers of [
    "not json", "{}", '[["NO","NO",0.9,0.9,800,0]]',
    '{"same-1": ["YES","YES",0.98,0.99,812,2]}', '{"same-1":["YES","YES",0.98,0.99,812]}',
    '{"same-1":["MAYBE","YES",0.98,0.99,812,2]}', '{"same-1":["YES","YES",1.5,0.99,812,2]}',
    '{"same-1":["YES","YES",0.98,0.99,-1,2]}', '{"same-1":["YES","YES",0.98,0.99,812,null]}',
    '{"same-1":["YES","YES",0.98,0.99,812,5]}', '{"Same One":["YES","YES",0.98,0.99,812,2]}',
    '{"same-1":["YES","YES",0.98,0.99,812,2],"different-1":["NO","NO",0.9,0.9,800,3]}',
  ]) refused({ canary_answers });
  const canary_answers = '{"unclear-1":[null,null,null,null,null,1]}';
  expect(accepted({ canary_answers }).canary_answers).toBe(canary_answers);
  expect(accepted({ canary_answers: null }).canary_answers).toBeNull();
});
