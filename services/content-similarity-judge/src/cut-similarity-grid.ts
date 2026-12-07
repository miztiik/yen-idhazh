/** Cut the signed range into the exact lower-grid and Assembly-floor slices. */
import { BUCKETS, type Bucket, type DrawSlice } from "./declare-similarity-preparation";
import { ceilInt, compareInt, decimalRatio, ratioToFloat } from "./exact-similarity-ratio";
import { GRID_NOISE, type DrawKnobs } from "./read-similarity-preparation-settings";

export type SliceGrid = { slices: DrawSlice[]; lowerAnchor: number; upperAnchor: number };

export function bucketBudgets(draw: DrawKnobs): Record<Bucket, number> {
  const weights = BUCKETS.map(bucket => BigInt(draw.bucket_weights[bucket]));
  const whole = weights.reduce((sum, weight) => sum + weight, 0n);
  const quotas = weights.map(weight => weight * BigInt(draw.pair_budget));
  const takes = quotas.map(quota => Number(quota / whole));
  const spare = draw.pair_budget - takes.reduce((sum, take) => sum + take, 0);
  const byRemainder = BUCKETS.map((_, index) => index).sort((a, b) =>
    compareInt(quotas[b]! % whole, quotas[a]! % whole) || compareInt(weights[b]!, weights[a]!) || a - b);
  for (const index of byRemainder.slice(0, spare)) takes[index] = takes[index]! + 1;
  return Object.fromEntries(BUCKETS.map((bucket, index) => [bucket, takes[index]!])) as Record<Bucket, number>;
}

export function cutSimilarityGrid(lower: number, floor: number, draw: DrawKnobs): SliceGrid {
  if (lower >= floor) throw new Error("Similarity merge floor must be above the lower threshold");
  const perUnit = Math.round(1 / draw.slice_width);
  const halfTicks = Math.round(draw.thin_band_half_width / draw.slice_width);
  const [numerator, tick] = decimalRatio(floor);
  const unit = BigInt(perUnit) * tick, half = BigInt(halfTicks) * tick;
  const lowerCenter = BigInt(Math.floor(lower * perUnit + GRID_NOISE)) * tick;
  const upperCenter = numerator * BigInt(perUnit);
  const lowerStart = lowerCenter - half, lowerEnd = lowerCenter + half;
  const upperStart = upperCenter - half, upperEnd = upperCenter + half;
  if (lowerStart < -unit + tick || upperEnd > unit - tick) {
    throw new Error("Similarity sampling bands must leave both tails at least one thin slice wide");
  }
  if (lowerEnd > upperStart) throw new Error("Similarity sampling bands overlap");
  const budgets = bucketBudgets(draw);
  const slices: DrawSlice[] = [];
  const push = (bucket: Bucket, start: bigint, end: bigint) => {
    slices.push({ bucket, low: ratioToFloat(start, unit), high: ratioToFloat(end, unit) });
  };
  const cut = (bucket: Bucket, start: bigint, end: bigint, step: bigint) => {
    for (let low = start; low < end; low += step) push(bucket, low, low + step < end ? low + step : end);
  };
  const maxSlices = (bucket: Bucket) => Math.max(1, Math.floor(budgets[bucket] / draw.min_pairs_per_slice));
  const straddle = (bucket: Bucket, start: bigint, center: bigint, end: bigint) => {
    const limit = maxSlices(bucket);
    if (limit === 1) {
      push(bucket, start, end);
      return;
    }
    // Both halves have equal whole-tick widths; maximize the number of full steps within the cap.
    let pieces = Math.min(halfTicks, Math.floor(limit / 2));
    while (halfTicks % pieces !== 0) pieces--;
    const step = BigInt(halfTicks / pieces) * tick;
    cut(bucket, start, center, step);
    cut(bucket, center, end, step);
  };
  push("fully_dissimilar", -unit, lowerStart);
  straddle("lower_thin", lowerStart, lowerCenter, lowerEnd);
  if (lowerEnd < upperStart) {
    const bucket = "middle_coarse";
    if (budgets[bucket] === 0) push(bucket, lowerEnd, upperStart);
    else {
      const configuredStep = BigInt(Math.round(draw.coarse_slice_width / draw.slice_width));
      const fundedStep = ceilInt(upperStart - lowerEnd, tick * BigInt(maxSlices(bucket)));
      cut(bucket, lowerEnd, upperStart, (configuredStep > fundedStep ? configuredStep : fundedStep) * tick);
    }
  }
  straddle("upper_thin", upperStart, upperCenter, upperEnd);
  push("fully_similar", upperEnd, unit);
  return { slices, lowerAnchor: ratioToFloat(lowerCenter, unit), upperAnchor: ratioToFloat(upperCenter, unit) };
}
