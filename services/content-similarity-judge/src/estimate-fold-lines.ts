/** What would each fold line fold, get wrong and catch, with each judged pair standing for its weight in pairs? */
import { LINE_REPLAY_ARMS, type LineReplayArm } from "../../cluster-stories/src/declare-line-replay";
import type { Truth } from "./resolve-pair-truth";

export type LinePair = { truth: Truth; weight: number; together: Record<LineReplayArm, readonly boolean[]> };
export type Range = { low: number; high: number };
export type LineFigure = {
  arm: LineReplayArm; value: number;
  /** Exact: the stories the replayed days would fold. The pair numbers below are weighted estimates. */
  stories: number; checked: number; folded: number; wrong: Range; repeats: Range;
  against_today: { stories: number; wrong: Range; repeats: Range };
};
export type ArmChange = { checked: number; folded: number; right: Range };
export type ArmDifference = { value: number; gained: ArmChange; lost: ArmChange };

const weigh = (pairs: readonly LinePair[], counts: (truth: Truth) => boolean) =>
  pairs.reduce((sum, pair) => counts(pair.truth) ? sum + pair.weight : sum, 0);
const range = (a: number, b: number): Range => ({ low: Math.min(a, b), high: Math.max(a, b) });

/** Every unknown pair counted as the same event, then every one counted as two. */
const countBothWays = (pairs: readonly LinePair[]) => ({
  asSame: { wrong: weigh(pairs, truth => truth === "different"), repeats: weigh(pairs, truth => truth !== "different") },
  asDifferent: { wrong: weigh(pairs, truth => truth !== "same"), repeats: weigh(pairs, truth => truth === "same") },
});

/** `today` is the current line under the current rules; every change is measured against it. */
export function estimateFoldLines({ pairs, days, lineValues, today }: {
  pairs: readonly LinePair[]; days: readonly { folded_items: Record<LineReplayArm, readonly number[]> }[];
  lineValues: readonly number[]; today: number;
}): LineFigure[] {
  const todayAt = lineValues.indexOf(today);
  if (todayAt < 0) throw new Error(`Today's line ${today} is not one of the replayed line values`);
  const measure = (arm: LineReplayArm, at: number) => {
    const folded = pairs.filter(pair => pair.together[arm][at]);
    return {
      stories: days.reduce((sum, day) => sum + day.folded_items[arm][at]!, 0),
      checked: folded.length, folded: weigh(folded, () => true), ...countBothWays(folded),
    };
  };
  const now = measure("rules", todayAt);
  return LINE_REPLAY_ARMS.flatMap(arm => lineValues.map((value, at) => {
    const { stories, checked, folded, asSame, asDifferent } = measure(arm, at);
    return {
      arm, value, stories, checked, folded,
      wrong: range(asSame.wrong, asDifferent.wrong), repeats: range(asSame.repeats, asDifferent.repeats),
      against_today: {
        stories: stories - now.stories,
        wrong: range(asSame.wrong - now.asSame.wrong, asDifferent.wrong - now.asDifferent.wrong),
        repeats: range(asSame.repeats - now.asSame.repeats, asDifferent.repeats - now.asDifferent.repeats),
      },
    };
  }));
}

/**
 * The width, in percentage points, of the share-wrong range at today's line after ruling each queued pair and every
 * pair before it. A ruling either way makes that pair known.
 */
export function narrowByRuling(
  pairs: readonly (LinePair & { key: string })[], todayAt: number, order: readonly string[],
): number[] {
  const folded = new Map(pairs.filter(pair => pair.together.rules[todayAt]).map(pair => [pair.key, pair]));
  const total = weigh([...folded.values()], () => true);
  let unknown = weigh([...folded.values()], truth => truth === "unknown");
  return order.map(key => {
    const pair = folded.get(key);
    if (pair?.truth === "unknown") unknown -= pair.weight;
    return total > 0 ? Math.max(0, 100 * unknown / total) : 0;
  });
}

/** At each value: the pairs the one-line arm folds that the rules do not, and the ones it gives up. */
export function compareArms(pairs: readonly LinePair[], lineValues: readonly number[]): ArmDifference[] {
  const change = (moved: readonly LinePair[]): ArmChange => {
    const { asSame, asDifferent } = countBothWays(moved);
    return { checked: moved.length, folded: weigh(moved, () => true), right: range(asSame.repeats, asDifferent.repeats) };
  };
  return lineValues.map((value, at) => ({
    value,
    gained: change(pairs.filter(pair => pair.together.one_line[at] && !pair.together.rules[at])),
    lost: change(pairs.filter(pair => pair.together.rules[at] && !pair.together.one_line[at])),
  }));
}
