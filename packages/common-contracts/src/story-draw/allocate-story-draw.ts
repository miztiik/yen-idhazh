/** Allocate each score bucket's ceiling across its populated slices and legal feedback gaps. */
import { BUCKETS, type Bucket, type DrawKnobs, type DrawSlice } from "./declare-story-draw";
import { absInt, ceilInt, compareInt, decimalRatio } from "./exact-story-draw-ratio";
import type { SliceGrid } from "./cut-story-draw-grid";

export type FeedbackGap = readonly [section: DrawSlice, reference: number];
export type FeedbackOutcome = "applied" | "no_eligible_target" | "no_movable_slots";
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
const cap = (budget: number, size: number, overflow: number) => {
  const [n, d] = decimalRatio(overflow);
  return Number(ceilInt(BigInt(budget) * n, BigInt(size) * d));
};
const reserve = (bucket: Bucket, budget: number, holding: number, draw: DrawKnobs) =>
  bucket === "upper_thin" && draw.upper_slice_edge_ratio !== null
    ? Math.min(draw.min_pairs_per_slice, Math.max(1, Math.floor(budget / Math.max(holding, 1)))) : 1;

export function bucketBudgets(draw: DrawKnobs): Record<Bucket, number> {
  const weights = BUCKETS.map(bucket => BigInt(draw.bucket_weights[bucket]));
  const whole = weights.reduce((total, weight) => total + weight, 0n);
  const quotas = weights.map(weight => weight * BigInt(draw.pair_budget));
  const takes = quotas.map(quota => Number(quota / whole));
  const spare = draw.pair_budget - sum(takes);
  const byRemainder = BUCKETS.map((_, index) => index).sort((a, b) =>
    compareInt(quotas[b]! % whole, quotas[a]! % whole) || compareInt(weights[b]!, weights[a]!) || a - b);
  for (const index of byRemainder.slice(0, spare)) takes[index] = takes[index]! + 1;
  return Object.fromEntries(BUCKETS.map((bucket, index) => [bucket, takes[index]!])) as Record<Bucket, number>;
}

function shareEvenly(budget: number, pools: readonly number[]): number[] {
  let low = 0, high = pools.reduce((max, pool) => Math.max(max, pool), 0);
  while (low < high) {
    const next = low + Math.ceil((high - low) / 2);
    if (sum(pools.map(pool => Math.min(pool, next))) <= budget) low = next;
    else high = next - 1;
  }
  const takes = pools.map(pool => Math.min(pool, low));
  let spare = budget - sum(takes);
  for (let i = 0; i < pools.length && spare > 0; i++) {
    if (pools[i]! > low) {
      takes[i] = takes[i]! + 1;
      spare--;
    }
  }
  return takes;
}

function taperWeights(slices: readonly DrawSlice[], anchor: number, unit: number, ratio: number): bigint[] {
  const edges = slices.map(({ low, high }) =>
    [BigInt(Math.round((low - anchor) * unit)), BigInt(Math.round((high - anchor) * unit))] as const);
  const below = -edges[0]![0], above = edges.at(-1)![1];
  const [edgeWeight, scale] = decimalRatio(ratio);
  return edges.map(([low, high]) => {
    const offset = low + high;
    const span = offset < 0n ? below : above, other = offset < 0n ? above : below;
    // Both sides share one denominator so equal remainders really do tie.
    return (high - low) * (2n * span * scale - (scale - edgeWeight) * absInt(offset)) * other;
  });
}

function shareWeighted(budget: number, pools: readonly number[], weights: readonly bigint[], minimum: number): number[] {
  const takes = pools.map(pool => Math.min(pool, minimum));
  let remaining = Math.min(budget, sum(pools)) - sum(takes);
  while (remaining > 0) {
    const room = pools.map((pool, index) => pool - takes[index]!);
    const open = room.flatMap((slots, index) => slots > 0 ? [index] : []);
    const weightSum = open.reduce((total, index) => total + weights[index]!, 0n);
    const quotas = open.map(index => BigInt(remaining) * weights[index]!);
    const shares = quotas.map(quota => Number(quota / weightSum));
    const byRemainder = open.map((_, index) => index).sort((a, b) =>
      compareInt(quotas[b]! % weightSum, quotas[a]! % weightSum) || a - b);
    for (const index of byRemainder.slice(0, remaining - sum(shares))) shares[index] = shares[index]! + 1;
    remaining = 0;
    for (const [i, index] of open.entries()) {
      const taken = Math.min(shares[i]!, room[index]!);
      takes[index] = takes[index]! + taken;
      remaining += shares[i]! - taken;
    }
  }
  return takes;
}

function nearer(left: DrawSlice, right: DrawSlice, reference: number): number {
  const [r, rd] = decimalRatio(reference);
  const distance = ({ low, high }: DrawSlice) => {
    const [l, ld] = decimalRatio(low), [h, hd] = decimalRatio(high);
    // The common 2*rd cancels from the two midpoint distances.
    return [absInt((l * hd + h * ld) * rd - 2n * r * ld * hd), ld * hd] as const;
  };
  const [ln, ld] = distance(left), [rn, hd] = distance(right);
  return compareInt(ln * hd, rn * ld);
}

export function allocateStoryDraw(grid: SliceGrid, pools: readonly number[], draw: DrawKnobs, gaps: readonly FeedbackGap[]) {
  const { slices } = grid;
  if (pools.length !== slices.length) throw new Error("Similarity needs one pool for each slice");
  const budgets = bucketBudgets(draw);
  const members = (bucket: Bucket) => slices.flatMap((slice, index) => slice.bucket === bucket ? [index] : []);
  const takes = slices.map(() => 0);
  for (const bucket of BUCKETS) {
    const indices = members(bucket), budget = budgets[bucket];
    if (!indices.length || !budget) continue;
    const holding = indices.filter(index => pools[index]! > 0).length;
    if (holding > budget) throw new Error(`Similarity pair budget cannot fund populated ${bucket} slices`);
    const ceiling = cap(budget, indices.length, draw.slice_overflow_factor);
    const effective = indices.map(index => Math.min(ceiling, pools[index]!));
    const taper = bucket === "lower_thin" ? draw.lower_slice_edge_ratio
      : bucket === "upper_thin" ? draw.upper_slice_edge_ratio : null;
    const anchor = bucket === "lower_thin" ? grid.lowerAnchor : grid.upperAnchor;
    const allocated = taper === null ? shareEvenly(budget, effective) : shareWeighted(budget, effective,
      taperWeights(indices.map(index => slices[index]!), anchor, Math.round(1 / draw.slice_width), taper),
      reserve(bucket, budget, holding, draw));
    indices.forEach((index, i) => { takes[index] = allocated[i]!; });
  }
  const targets = gaps.map(([gap, reference]) => members(gap.bucket).filter(index =>
    budgets[gap.bucket] > 0 && pools[index]! > 0 && Math.max(gap.low, slices[index]!.low) < Math.min(gap.high, slices[index]!.high))
    .sort((a, b) => nearer(slices[a]!, slices[b]!, reference) || a - b)[0]);
  const outcomes: FeedbackOutcome[] = [];
  for (const [i, [gap, reference]] of gaps.entries()) {
    const target = targets[i];
    if (target === undefined) {
      outcomes.push("no_eligible_target");
      continue;
    }
    const siblings = members(gap.bucket), budget = budgets[gap.bucket];
    const minimum = reserve(gap.bucket, budget, siblings.filter(index => pools[index]! > 0).length, draw);
    let room = Math.min(pools[target]!, cap(budget, siblings.length, draw.slice_overflow_factor)) - takes[target]!;
    const donors = siblings.filter(index => !targets.includes(index) && takes[index]! > minimum)
      .sort((a, b) => nearer(slices[b]!, slices[a]!, reference) || a - b);
    let moved = false;
    for (const donor of donors) {
      if (room === 0) break;
      const transfer = Math.min(room, takes[donor]! - minimum);
      takes[donor] = takes[donor]! - transfer;
      takes[target] = takes[target]! + transfer;
      room -= transfer;
      moved = true;
    }
    outcomes.push(moved ? "applied" : "no_movable_slots");
  }
  return { takes, outcomes };
}
