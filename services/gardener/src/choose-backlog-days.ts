/** Which days may a task that keeps a tree of day folders look inside this wake: the days before its first kept day, or the range a person named? */
import { TaskInputError } from "./declare-task-errors";
import { addUtcDays, daysBetween, isUtcDay } from "./name-utc-periods";

/** The `lookback` days immediately before an exclusive boundary, oldest first. */
export function daysBefore(firstKept: string, lookback: number): string[] {
  if (!Number.isInteger(lookback) || lookback < 1) throw new TaskInputError("day lookback must be at least one");
  return Array.from({ length: lookback }, (_unused, offset) => addUtcDays(firstKept, offset - lookback));
}

export type BacklogDaysInput = Readonly<{
  // The inclusive range a person named, or the scheduled window the runner built, or null when the task was handed none.
  range: readonly [string, string] | null;
  // The oldest day the window keeps, or null when it keeps every day.
  firstKept: string | null;
  // How many earlier periods a scheduled pass also examines beyond the one that just expired.
  lookbackPeriods: number;
  // How a refusal names the range, so that each task says it in its own words: "digest-fragments backlog range".
  subject: string;
}>;

/**
 * The days this wake looks inside, oldest first. Without a range it is the first kept day's `lookbackPeriods + 1`
 * predecessors, and nothing when the window keeps every day. A range is held to what a backlog pass may name: day
 * ends, in order, and wholly before the first kept day, so a named range can never reach a day the window keeps.
 */
export function chooseBacklogDays(input: BacklogDaysInput): string[] {
  const { range, firstKept, subject } = input;
  if (range === null) return firstKept === null ? [] : daysBefore(firstKept, input.lookbackPeriods + 1);
  const [first, last] = range;
  if (!isUtcDay(first) || !isUtcDay(last)) throw new TaskInputError(`${subject} names its ends as YYYY-MM-DD days`);
  if (first > last) throw new TaskInputError(`${subject} starts after it ends`);
  if (firstKept === null || last >= firstKept) throw new TaskInputError(`${subject} must end before the kept-day boundary`);
  return Array.from({ length: daysBetween(first, last) + 1 }, (_unused, offset) => addUtcDays(first, offset));
}
