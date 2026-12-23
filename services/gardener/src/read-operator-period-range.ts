/** Which inclusive range did an operator ask one task's backlog pass to cover, in the grain that task keeps? */
import type { TaskPolicy } from "@idhazh/common-contracts";
import { OperatorUsageRefusal } from "./declare-operator-command";
import { isMonthStem, isUtcDay } from "./name-utc-periods";

/** Null when the line names no range. `named` is the declaration of the one task the line names, if it names one. */
export function readOperatorPeriodRange(
  start: string | undefined, end: string | undefined, named: TaskPolicy | undefined,
): readonly [string, string] | null {
  if (start === undefined && end === undefined) return null;
  if (start === undefined || end === undefined) throw new OperatorUsageRefusal("--from and --to must be supplied together");
  if (named === undefined) throw new OperatorUsageRefusal("--from and --to are available only with one named task");
  if (named.kind === "compaction" || named.window.unit === "months") {
    if (!isMonthStem(start) || !isMonthStem(end)) throw new OperatorUsageRefusal("--from and --to must be real YYYY-MM months for this task");
  } else if (named.kind === "retention" && named.window.unit === "days") {
    if (!isUtcDay(start) || !isUtcDay(end)) throw new OperatorUsageRefusal("--from and --to must be YYYY-MM-DD dates for this task");
  } else {
    throw new OperatorUsageRefusal("this task has no date- or month-based backlog range");
  }
  // Both are written in one grain, so their text order is their time order.
  if (start > end) throw new OperatorUsageRefusal("--from must not be later than --to");
  return [start, end];
}
