/** Locate affected half-open slices exactly on the reference-relative decimal advice grid. */
import { cutStoryDrawGrid } from "@idhazh/common-contracts/story-draw/grid";
import type { DrawSampling, DrawSlice } from "./declare-similarity-preparation";
import type { ThresholdSide } from "./declare-similarity-threshold-row";
import { absInt, decimalRatio, ratioToFloat } from "@idhazh/common-contracts/story-draw/ratio";
import { GRID_NOISE, type ReviewJudgeKnobs } from "./read-similarity-preparation-settings";

export type Interval = readonly [number, number];
const parts = (a: number, b: number) => {
  const [x, d] = decimalRatio(a), [y, e] = decimalRatio(b);
  return [x * e, y * d, d * e] as const;
};
export function decimalAdd(a: number, b: number) {
  const [x, y, d] = parts(a, b);
  return ratioToFloat(x + y, d);
}
export function gapDirection(crossing: number, reference: number, ignore: number) {
  const [x, y, d] = parts(crossing, reference), [limit, scale] = decimalRatio(ignore);
  return absInt(x - y) * scale <= limit * d ? 0 : x > y ? 1 : -1;
}

export function adviceGrid(reference: number, width: number) {
  const [base, divisor] = decimalRatio(reference), [step, scale] = decimalRatio(width);
  const edge = (tick: number) => ratioToFloat(base * scale + BigInt(tick) * step * divisor, divisor * scale);
  const interval = (tick: number): Interval => [edge(tick), edge(tick + 1)];
  return {
    reference,
    interval,
    edge,
    tickFor(side: ThresholdSide, crossing: number) {
      const [x, y, d] = parts(crossing, reference);
      const n = (x - y) * scale, den = d * step;
      const whole = n / den, rem = n % den;
      const rounded = whole + (side === "upper" && rem > 0n ? 1n : side === "lower" && rem < 0n ? -1n : 0n);
      const tick = Number(rounded);
      if (!Number.isSafeInteger(tick)) throw new Error("Similarity advice grid tick is not exact");
      return tick;
    },
    towards(tick: number): Interval[] {
      return Array.from({ length: Math.abs(tick) }, (_, i) => interval(tick > 0 ? i : -1 - i));
    },
  };
}
export type AdviceGrid = ReturnType<typeof adviceGrid>;

export function drawableAdvice(lower: number, upper: number, config: ReviewJudgeKnobs) {
  const { thresholds: rules, draw } = config;
  if (lower < rules.lowest_lower_threshold || upper > rules.highest_upper_threshold
    || upper - lower + GRID_NOISE * draw.slice_width < rules.smallest_gap) return false;
  try { cutStoryDrawGrid(lower, upper, draw); return true; }
  catch { return false; }
}

export function gapInDraw(gap: Interval | null, sampling: DrawSampling): DrawSlice | null {
  if (gap === null || !(-1 <= gap[0] && gap[0] < gap[1] && gap[1] <= 1)) return null;
  const [x, y, d] = parts(...gap), twice = 2n * d;
  const fits = ({ low, high }: DrawSlice) => {
    const [a, b] = decimalRatio(low), [c, e] = decimalRatio(high);
    return a * twice <= (x + y) * b && (x + y) * e < c * twice;
  };
  const slice = sampling.slices.find(fits);
  if (!slice) throw new Error("The unresolved interval does not meet the prepared grid");
  return { low: gap[0], high: gap[1], bucket: slice.bucket };
}
