/** Which longest run of periods fits the bytes, the time and the writer's size a step has left, and what stops the step at the first that does not? */
import { stopAtCeiling, stopForFault } from "./declare-compaction-stop";
import type { Stop } from "./declare-compaction-stop";
import type { PackCost } from "./estimate-pack-cost";

export type PeriodNeeds = Readonly<{
  // The listed files fetching the period would bring that the checkout lacks, with what each weighs. A file two periods share counts once.
  lacking: ReadonlyMap<string, number>;
  // What packing the period costs, or null when that cannot be told before the period is read.
  cost: PackCost | null;
}>;

export type Budgets = Readonly<{
  // What is left of the shard's download budget, and all of it, in bytes; null when the shard has none.
  bytes: Readonly<{ room: number; whole: number }> | null;
  // What is left of the shard's time, and all of it, in milliseconds; null when the shard has none.
  time: Readonly<{ left: number; whole: number }> | null;
  // The most cells the writer takes in one write; null when nothing bounds a write.
  maxCells: number | null;
}>;

// The budget that ended the run and the numbers it was judged by: what the period alone needs, what is left, and
// all of it, so whoever says it says what was decided.
export type OverBudget = Readonly<{
  budget: "bytes" | "time" | "cells";
  stop: Stop;
  needed: number;
  room: number;
  whole: number;
}>;

export type FittedPeriods = Readonly<{ fits: readonly string[]; over: OverBudget | null }>;

// A period that fits what a whole wake has but not what is left of this one ends the step at the ceiling, for a later wake with a whole budget. One
// larger than the whole budget could never be taken, so it fails and says a person must act: a knob to raise or a period to split.
function overOf(budget: OverBudget["budget"], period: string, sizes: { needed: number; room: number; whole: number }): OverBudget {
  const stop = sizes.needed > sizes.whole ? stopForFault(period, "manual-action") : stopAtCeiling(period);
  return { budget, stop, ...sizes };
}

const total = (sizes: Iterable<number>): number => {
  let sum = 0;
  for (const size of sizes) sum += size;
  return sum;
};

/**
 * The longest run of these periods, oldest first, that fits every budget, read off the sizes the listing already
 * holds so nothing is downloaded to decide. The bytes are counted over the whole run, a file two periods share once,
 * and so is the time; the size of a write is each period's own. The first period that does not fit ends the run and
 * is named, and a period that fails a budget for good beats one that only waits.
 */
export function fitPeriodsToBudgets(periods: readonly string[], needsOf: (period: string) => PeriodNeeds, budgets: Budgets): FittedPeriods {
  // A shard with no budget of any kind fits every period, and none is asked about.
  if (budgets.bytes === null && budgets.time === null && budgets.maxCells === null) return { fits: [...periods], over: null };
  const held = new Map<string, number>();
  let spentMilliseconds = 0;
  const fits: string[] = [];
  for (const period of periods) {
    const needs = needsOf(period);
    const verdicts: OverBudget[] = [];
    const { cost } = needs;
    if (budgets.maxCells !== null && cost !== null && cost.cells > budgets.maxCells) {
      verdicts.push(overOf("cells", period, { needed: cost.cells, room: budgets.maxCells, whole: budgets.maxCells }));
    }
    if (budgets.bytes !== null) {
      const cumulative = total(new Map([...held, ...needs.lacking]).values());
      if (cumulative > 0 && cumulative > budgets.bytes.room) {
        verdicts.push(overOf("bytes", period, { needed: total(needs.lacking.values()), ...budgets.bytes }));
      }
    }
    if (budgets.time !== null && cost !== null && spentMilliseconds + cost.milliseconds > budgets.time.left) {
      verdicts.push(overOf("time", period, { needed: cost.milliseconds, room: budgets.time.left, whole: budgets.time.whole }));
    }
    const over = verdicts.find(verdict => verdict.stop.because === "failed") ?? verdicts[0];
    if (over !== undefined) return { fits, over };
    for (const [path, size] of needs.lacking) held.set(path, size);
    spentMilliseconds += cost?.milliseconds ?? 0;
    fits.push(period);
  }
  return { fits, over: null };
}
