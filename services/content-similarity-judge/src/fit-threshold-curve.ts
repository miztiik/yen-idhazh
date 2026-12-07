/** Fit the inherited two-parameter logistic curve with a pull on steepness. */
import type { SimilarityThresholdRow, ThresholdSide } from "./declare-similarity-threshold-row";
import { accurateSum } from "./reduce-similarity-numbers";
import { lookbackDays } from "./select-threshold-evidence";
import type { ReviewThresholdKnobs } from "./read-similarity-preparation-settings";

type Curve = { intercept: number; steepness: number };
// These numerical limits define convergence of the two-parameter solver, not tuning policy.
const MAX_NEWTON_STEPS = 50, MAX_HALVINGS = 40, SETTLED_STEP = 1e-6, HEIGHT_NOISE = 1e-12;
function sigmoid(z: number): number {
  if (z >= 0) return 1 / (1 + Math.exp(-z));
  const smaller = Math.exp(z);
  return smaller / (1 + smaller);
}
export const probabilityAt = (curve: Curve, score: number) => sigmoid(curve.intercept + curve.steepness * score);
export function scoreAt(curve: Curve, share: number) {
  const score = (Math.log(share / (1 - share)) - curve.intercept) / curve.steepness;
  return Number.isFinite(score) ? score : null;
}

export function fitThresholdCurve(scores: readonly number[], answers: readonly number[], centre: number, spread: number): Curve | null {
  if (scores.length !== answers.length) throw new Error("One answer is needed for each score");
  if (scores.length === 0) return null;
  const spreadSquared = spread ** 2, pull = 1 / spreadSquared;
  function surface(a: number, b: number) {
    let total = 0;
    scores.forEach((score, index) => {
      const z = a + b * score;
      total += answers[index]! * z - (Math.max(z, 0) + Math.log1p(Math.exp(-Math.abs(z))));
    });
    return total - (b - centre) ** 2 / (2 * spreadSquared);
  }
  const meanScore = accurateSum(scores) / scores.length;
  const meanAnswer = Math.min(Math.max(accurateSum(answers) / answers.length, 0.01), 0.99);
  let a = Math.log(meanAnswer / (1 - meanAnswer)) - centre * meanScore, b = centre;
  let height = surface(a, b);
  for (let iteration = 0; iteration < MAX_NEWTON_STEPS; iteration++) {
    let slopeA = 0, slopeB = 0, weight = 0, weightScore = 0, weightSquare = 0;
    scores.forEach((score, index) => {
      const chance = sigmoid(a + b * score), miss = answers[index]! - chance, curvature = chance * (1 - chance);
      slopeA += miss;
      slopeB += miss * score;
      weight += curvature;
      weightScore += curvature * score;
      weightSquare += curvature * score * score;
    });
    slopeB -= (b - centre) * pull;
    weightSquare += pull;
    const determinant = weight * weightSquare - weightScore * weightScore;
    if (!(determinant > 0)) return null;
    const stepA = (weightSquare * slopeA - weightScore * slopeB) / determinant;
    const stepB = (weight * slopeB - weightScore * slopeA) / determinant;
    if (Math.max(Math.abs(stepA), Math.abs(stepB)) < SETTLED_STEP) {
      a += stepA;
      b += stepB;
      return b > 0 && Number.isFinite(a) && Number.isFinite(b) ? { intercept: a, steepness: b } : null;
    }
    let scale = 1, raised = 0, stepTaken = false;
    for (let half = 0; half < MAX_HALVINGS; half++) {
      raised = surface(a + scale * stepA, b + scale * stepB);
      if (raised >= height - HEIGHT_NOISE * Math.max(1, Math.abs(height))) {
        stepTaken = true;
        break;
      }
      scale /= 2;
    }
    if (!stepTaken) return null;
    a += scale * stepA;
    b += scale * stepB;
    height = raised;
  }
  return null;
}

export function thresholdPull(history: readonly SimilarityThresholdRow[], side: ThresholdSide, date: string, rules: ReviewThresholdKnobs) {
  const first = lookbackDays(date, rules.pull_window_nights)[0]!;
  const newest = new Map(history.filter(row => first <= row.date && row.date < date).map(row => [row.date, row]));
  const steepness = [...newest.values()].map(row => row[`${side}_curve_steepness`]).filter(one => one !== null)
    .sort((a, b) => a - b);
  if (steepness.length < rules.pull_minimum_nights) return rules.pull_start_steepness;
  const middle = Math.floor(steepness.length / 2);
  return steepness.length % 2 ? steepness[middle]! : (steepness[middle - 1]! + steepness[middle]!) / 2;
}
