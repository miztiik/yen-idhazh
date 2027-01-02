/** What one pass does a compaction record for the wake, when it ran a pass for each of its trial roots in order? */
import type { PeriodsTaken } from "@idhazh/common-contracts";
import type { Pass } from "./declare-task-pass";

const once = <Value>(values: readonly Value[]): Value[] => [...new Set(values)];

const newer = (held: string | null, next: string | null): string | null => (
  next !== null && (held === null || next > held) ? next : held
);

const sumWhenAllKnown = (values: readonly (number | null)[]): number | null => values.reduce<number | null>(
  (total, value) => (total === null || value === null ? null : total + value), 0,
);

// Each mark keeps the newest any root reached, and each list names every member once, in the order the roots met it.
function mergePeriods(held: PeriodsTaken, next: PeriodsTaken): PeriodsTaken {
  return {
    days_packed: once([...held.days_packed, ...next.days_packed]),
    days_retaken: once([...held.days_retaken, ...next.days_retaken]),
    months_closed: once([...held.months_closed, ...next.months_closed]),
    years_packed: once([...held.years_packed, ...next.years_packed]),
    years_expired: once([...held.years_expired, ...next.years_expired]),
    months_dropped: once([...held.months_dropped, ...next.months_dropped]),
    raw_days_dropped: once([...held.raw_days_dropped, ...next.raw_days_dropped]),
    empty_periods: once([...held.empty_periods, ...next.empty_periods]),
    lost_days: once([...held.lost_days, ...next.lost_days]),
    set_aside_paths: once([...held.set_aside_paths, ...next.set_aside_paths]),
    daily_mark: newer(held.daily_mark, next.daily_mark),
    monthly_mark: newer(held.monthly_mark, next.monthly_mark),
    yearly_mark: newer(held.yearly_mark, next.yearly_mark),
  };
}

/**
 * The window starts where the first root's did, and the ceiling, the reason it stopped and its fault are the last
 * root's, which is the one that ended the wake. Counts add up, and each list of paths names a path once; `pages_read`
 * and `stored_bytes` are null when any root's is. A record has periods only when the first root has them, and then
 * every later root that has them joins in.
 */
export function mergeRootPasses(passes: readonly Pass[]): Pass {
  const first = passes[0];
  const last = passes.at(-1);
  if (first === undefined || last === undefined) throw new Error("a compaction ran no pass to record");
  return {
    ...last,
    since: first.since,
    until: first.until,
    seen: passes.reduce((total, pass) => total + pass.seen, 0),
    selected: passes.reduce((total, pass) => total + pass.selected, 0),
    taken: once(passes.flatMap(pass => pass.taken)),
    written: once(passes.flatMap(pass => pass.written)),
    bytes_freed: passes.reduce((total, pass) => total + pass.bytes_freed, 0),
    appended: once(passes.flatMap(pass => pass.appended)),
    handled_through: passes.reduce<string | null>((held, pass) => pass.handled_through ?? held, null),
    recovered: passes.flatMap(pass => pass.recovered),
    pages_read: sumWhenAllKnown(passes.map(pass => pass.pages_read)),
    periods: first.periods === null ? null : passes.slice(1).reduce(
      (held, pass) => (pass.periods === null ? held : mergePeriods(held, pass.periods)), first.periods,
    ),
    stored_bytes: sumWhenAllKnown(passes.map(pass => pass.stored_bytes)),
  };
}
