/** Which join scorer do the judged joins fit, and does it clear its gates on joins the fit never saw? */
import LogisticRegression from "ml-logistic-regression";
import { Matrix } from "ml-matrix";
import { boundShare } from "./bound-share";
import { findMissedJoinBreach, type AdoptionLimits } from "./decide-tree-trial";
import {
  readJoinFeatures, type JoinFeatures, type JoinScorer, type JoinScorerSettings,
} from "./declare-join-scorer";
import type { AnsweredCase } from "./read-judged-cases";
import { scoreEventJoin, clearsJoinBar } from "./score-event-join";
import { compareTallies, tallyCase, type BootstrapOptions, type JudgedCase } from "./score-reference-groups";

export type JoinExample = {
  judged: JudgedCase;
  window: AnsweredCase["row"]["window"];
  /** The published days of the stories it asks about. */
  days: string[];
  features: JoinFeatures;
  /** What the fixed join rule decided for the same candidate. */
  rule_joins: boolean;
};

/**
 * Agreed YES or NO answers to a join the linker measured in full; a question drawn another way teaches nothing.
 * The founder similarity is needed too, whatever the scorer weighs, since the founder floor gates every join.
 */
export function listJoinExamples(answered: readonly AnsweredCase[], features: JoinScorer["features"]): JoinExample[] {
  return answered.flatMap(({ row, judged }) => {
    if (judged.task !== "event_join" || !judged.agreed || (judged.answer !== "YES" && judged.answer !== "NO")) return [];
    const held = new Map(row.features.map(feature => [feature.name, feature.value]));
    const rule = held.get("rule_passes");
    if (rule === undefined || ["founder_similarity" as const, ...features].some(name => !held.has(name))) return [];
    return [{
      judged, window: row.window, days: row.subject_ids.map(subject => subject.day), rule_joins: rule === 1,
      features: readJoinFeatures(held),
    }];
  });
}

/**
 * The held-out joins are the holdout window's. The fit sees no story published in that window, so no story, and no
 * near copy of one, sits on both sides.
 */
export function splitJoinExamples(examples: readonly JoinExample[], holdout: { from: string; to: string }) {
  const inside = (day: string) => day >= holdout.from && day <= holdout.to;
  return {
    fit: examples.filter(one => one.window !== "holdout" && !one.days.some(inside)),
    holdout: examples.filter(one => one.window === "holdout"),
  };
}

const joinedAt = (scorer: JoinScorer, founderFloor: number) => (one: JoinExample) => clearsJoinBar(
  { founder_similarity: one.features.founder_similarity, probability: scoreEventJoin(scorer, one.features) },
  { founder_floor: founderFloor, cut: scorer.cut });

/** Weighted precision and F1 of the joins a cut makes. */
function measureCut(examples: readonly JoinExample[], joins: (one: JoinExample) => boolean) {
  let joined = 0, right = 0, same = 0;
  for (const one of examples) {
    const { weight, answer } = one.judged;
    if (answer === "YES") same += weight;
    if (!joins(one)) continue;
    joined += weight;
    if (answer === "YES") right += weight;
  }
  const precision = joined === 0 ? 0 : right / joined, recall = same === 0 ? 0 : right / same;
  return { precision, f1: precision + recall === 0 ? 0 : 2 * precision * recall / (precision + recall) };
}

/** The cut with the best F1 whose precision on the fit joins reaches the floor, under the founder floor. */
function chooseCut(
  scorer: JoinScorer, examples: readonly JoinExample[], founderFloor: number, precisionFloor: number,
): number | null {
  const cuts = [...new Set(examples.map(one => scoreEventJoin(scorer, one.features)))].sort((a, b) => b - a);
  let best: { cut: number; f1: number } | null = null;
  for (const cut of cuts) {
    const { precision, f1 } = measureCut(examples, joinedAt({ ...scorer, cut }, founderFloor));
    if (precision >= precisionFloor && (best === null || f1 > best.f1)) best = { cut, f1 };
  }
  return best === null ? null : Math.min(1 - 1e-9, Math.max(1e-9, best.cut));
}

function standardize(examples: readonly JoinExample[], features: JoinScorer["features"]) {
  const means = features.map(name => examples.reduce((sum, one) => sum + one.features[name], 0) / examples.length);
  const scales = features.map((name, index) => Math.sqrt(examples.reduce((sum, one) =>
    sum + (one.features[name] - means[index]!) ** 2, 0) / examples.length) || 1);
  return { means, scales };
}

/** Null with why, when the fit joins cannot give a scorer. */
export function fitJoinScorer(
  examples: readonly JoinExample[], settings: JoinScorerSettings, founderFloor: number,
): { scorer: JoinScorer } | { scorer: null; reason: string } {
  const answers = new Set(examples.map(one => one.judged.answer));
  if (examples.length < settings.min_cases || answers.size < 2) {
    return { scorer: null, reason: `${examples.length} of ${settings.min_cases} judged fit joins, both answers needed` };
  }
  const { features } = settings;
  const { means, scales } = standardize(examples, features);
  // The library fits no intercept, so a column of ones carries it, and sums its gradient over the cases.
  const inputs = new Matrix(examples.map(one =>
    [1, ...features.map((name, index) => (one.features[name] - means[index]!) / scales[index]!)]));
  const model = new LogisticRegression({
    numSteps: settings.fit_steps, learningRate: settings.learning_rate / examples.length,
  });
  model.train(inputs, Matrix.columnVector(examples.map(one => Number(one.judged.answer === "YES"))));
  const [intercept, ...weights] = model.classifiers[0]!.weights.to1DArray() as [number, ...number[]];
  const scorer: JoinScorer = { features, means, scales, weights, intercept, cut: 0.5 };
  const cut = chooseCut(scorer, examples, founderFloor, settings.precision_floor);
  if (cut === null) {
    return { scorer: null, reason: `no cut reaches precision ${settings.precision_floor} on ${examples.length} fit joins` };
  }
  return { scorer: { ...scorer, cut } };
}

/** The new cut, moved no further than one week's step from the cut in force. */
export function limitCutStep(scorer: JoinScorer, inForce: JoinScorer | null, step: number): JoinScorer {
  if (inForce === null) return scorer;
  return { ...scorer, cut: Math.min(inForce.cut + step, Math.max(inForce.cut - step, scorer.cut)) };
}

const percent = (share: number) => `${(share * 100).toFixed(1)}%`;

/**
 * A version may join only when the lower bound of its held-out precision reaches the floor, enough held-out joins are
 * to another event to show it surely joins fewer of them than the fixed rule, and it stays under the missed-join
 * ceiling, whose reference is the holdout window replayed at the reference floors. Its joins are measured under the
 * founder floor, as it runs.
 */
export function checkJoinScorer(
  scorer: JoinScorer, holdout: readonly JoinExample[], settings: JoinScorerSettings, bootstrap: BootstrapOptions,
  founderFloor: number, limits: AdoptionLimits,
): { passes: boolean; reason: string } {
  const refused = (reason: string) => ({ passes: false, reason });
  if (holdout.length < settings.min_holdout_joins) {
    return refused(`${holdout.length} of ${settings.min_holdout_joins} held-out judged joins`);
  }
  const different = holdout.filter(one => one.judged.answer === "NO").length;
  if (different < limits.minDifferentCases) {
    return refused(`${different} of ${limits.minDifferentCases} held-out judged joins of two events`);
  }
  const joins = joinedAt(scorer, founderFloor);
  const precision = boundShare(holdout.filter(joins).map(one =>
    ({ weight: one.judged.weight, hit: one.judged.answer === "YES" })), bootstrap.confidence);
  const floor = percent(settings.precision_floor);
  if (precision === null || precision.low < settings.precision_floor) {
    const low = precision === null ? "none" : percent(precision.low);
    return refused(`held-out precision lower bound ${low}, floor ${floor}, on ${holdout.length} joins`);
  }
  // Each judged join is scored as the two-report partition it decides, so the comparison is paired case by case.
  const tally = (one: JoinExample, joined: boolean) => {
    const report = one.judged.subjects.find(subject => subject.role === "new_report")!.story_key;
    return tallyCase(one.judged, { cluster: () => "", event: key => !joined && key === report ? "apart" : "held" });
  };
  const compared = compareTallies(holdout.map(one => tally(one, one.rule_joins)),
    holdout.map(one => tally(one, joins(one))), bootstrap);
  const wrong = compared.get("event_wrong_join_share");
  if (wrong === undefined || wrong.high >= 0) {
    return refused(`not surely fewer wrong joins than the fixed rule on ${holdout.length} held-out joins`);
  }
  // A join whose stories the reference replay does not hold is left out of both sides.
  const reference = holdout.map(one => tallyCase(one.judged, limits.reference));
  const breach = findMissedJoinBreach(compareTallies(reference, holdout.map((one, at) =>
    Object.keys(reference[at]!).length === 0 ? {} : tally(one, joins(one))), bootstrap), limits.maxMissedRise);
  if (breach !== null) return refused(`${breach} on ${holdout.length} held-out joins`);
  return { passes: true, reason: `held-out precision lower bound ${percent(precision.low)}, floor ${floor}, and surely fewer wrong joins than the fixed rule on ${holdout.length} joins` };
}
