/** What does the record say for what a compaction pass did: the Pass, and the periods it took compared with the indexes it read? */
import type { PeriodsTaken, Recovery, TaskOutcome } from "@idhazh/common-contracts";
import type { Stop } from "./declare-compaction-stop";
import type { PeriodEntries, PeriodEntry } from "./declare-period-entries";
import { createPass } from "./declare-task-pass";
import type { Pass } from "./declare-task-pass";
import { LEDGER_PERIODS } from "./name-ledger-folders";
import type { LedgerPeriod } from "./name-ledger-folders";
import { dayBounds } from "./name-utc-periods";
import { pickPassStop } from "./pick-pass-stop";
import type { PeriodMarks } from "./work-out-marks";

export type PeriodsTakenInput = Readonly<{
  // Each index's entries as the pass read them, before it rebuilt an absent one, so a rebuilt entry counts as written.
  before: PeriodEntries;
  // The entries as the pass holds them when it ends.
  after: PeriodEntries;
  // The indexed years the expiry took, oldest first: a year that leaves the index leaves no entry to compare.
  expiredYears: readonly string[];
  // Each file moved to the set-aside folder, by the path it had.
  setAsidePaths: readonly string[];
  // Where each mark ended.
  marks: PeriodMarks;
}>;

function isSameEntry(held: PeriodEntry | undefined, entry: PeriodEntry): boolean {
  return held !== undefined && held.covers === entry.covers && held.rows === entry.rows && held.bytes === entry.bytes
    && (held.file_sha256 ?? null) === (entry.file_sha256 ?? null) && held.state === entry.state && held.set_aside === entry.set_aside
    && held.lost_days.length === entry.lost_days.length && held.lost_days.every((day, position) => day === entry.lost_days[position]);
}

// The entries of one index that are new or changed since `before`, oldest first.
function writtenSince(input: PeriodsTakenInput, period: LedgerPeriod): PeriodEntry[] {
  return [...input.after[period].entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .filter(([covers, entry]) => !isSameEntry(input.before[period].get(covers), entry))
    .map(([, entry]) => entry);
}

/**
 * An entry written since `before` is listed under its state, an adopted one too; a packed day written again is a day
 * taken again, whatever its state. A day is lost when a written entry newly lists it, and a period with no row is
 * empty when no entry named it before. Expired years and set-asides are read off what the steps kept, and a year
 * packed takes its months out of the index too. A served declaration drops no month and no raw day.
 */
export function createPeriodsTaken(input: PeriodsTakenInput): PeriodsTaken {
  const written = { daily: writtenSince(input, "daily"), monthly: writtenSince(input, "monthly"), yearly: writtenSince(input, "yearly") };
  const added = LEDGER_PERIODS.flatMap(period => written[period].filter(entry => !input.before[period].has(entry.covers)));
  const packed = new Set(added.filter(entry => entry.state === "packed").map(entry => entry.covers));
  const lost = new Set(added.filter(entry => entry.state === "lost").map(entry => entry.covers));
  for (const period of ["monthly", "yearly"] as const) {
    for (const entry of written[period]) {
      const before = new Set(input.before[period].get(entry.covers)?.lost_days ?? []);
      for (const day of entry.lost_days) if (!before.has(day)) lost.add(day);
    }
  }
  return {
    days_packed: written.daily.filter(entry => packed.has(entry.covers)).map(entry => entry.covers),
    days_retaken: written.daily.filter(entry => input.before.daily.has(entry.covers)).map(entry => entry.covers),
    months_closed: written.monthly.filter(entry => packed.has(entry.covers)).map(entry => entry.covers),
    years_packed: written.yearly.filter(entry => packed.has(entry.covers)).map(entry => entry.covers),
    years_expired: [...input.expiredYears],
    months_dropped: [],
    raw_days_dropped: [],
    empty_periods: added.filter(entry => entry.state === "empty").map(entry => entry.covers),
    lost_days: [...lost].sort(),
    set_aside_paths: [...input.setAsidePaths],
    daily_mark: input.marks.daily,
    monthly_mark: input.marks.monthly,
    yearly_mark: input.marks.yearly,
  };
}

export type CompactionPassInput = Readonly<{
  // The ledger's name: the pass's `collection`.
  ledger: string;
  dryRun: boolean;
  // The first and last UTC month a person named for the run, or null on a scheduled wake.
  operatorRange: readonly [string, string] | null;
  // The newest UTC day due on this wake, which ends the pass's window when no range is named.
  newestDueDay: string;
  // The files the pass decided to write, in the order it decided them: data, then the indexes, yearly first.
  writes: readonly string[];
  // The files the pass decided to delete, in the order it decided them, each with what the delete frees: a file moved aside frees none.
  deletes: readonly Readonly<{ path: string; weight: number }>[];
  // The raw day folders the pass listed, and every file it read, weighed, deleted or set aside.
  rawDaysListed: number;
  looked: Iterable<string>;
  // The stops of the steps, in step order.
  stops: readonly Stop[];
  recovered: readonly Recovery[];
  idleOutcome: TaskOutcome;
  periods: PeriodsTaken;
  // Each index's entries naming the files the tree holds once the pass's commit lands.
  treeEntries: PeriodEntries;
}>;

const once = (paths: Iterable<string>): string[] => [...new Set(paths)];

const bytesNamedBy = (entries: PeriodEntries): number => LEDGER_PERIODS.reduce(
  (total, period) => [...entries[period].values()].reduce((sum, entry) => sum + entry.bytes, total), 0,
);

/**
 * The record of a pass that ran its steps. `taken` is every file deleted and `written` every file written, each once in
 * the order it was decided, and a dry run reports the same lists a live pass carries out. `bytes_freed` is what the
 * deletes free and is never netted against the writes. `stored_bytes` adds up the data files `treeEntries` names.
 * `seen` counts every raw day folder listed and every file read or weighed. The pass ends on the first defect, else the
 * first cause outside the code, else the first budget, else it ran out. Nothing is spared: a served declaration drops
 * no month, so `selected` is what was taken.
 */
export function createCompactionPass(input: CompactionPassInput): Pass {
  const taken = once(input.deletes.map(change => change.path));
  const stop = pickPassStop(input.stops);
  const range = input.operatorRange === null ? null : dayBounds(input.operatorRange[0], input.operatorRange[1]);
  return createPass({
    collection: input.ledger,
    since: range === null ? null : range[0],
    until: range === null ? input.newestDueDay : range[1],
    ceiling: null,
    dry_run: input.dryRun,
    seen: input.rawDaysListed + once(input.looked).length,
    selected: taken.length,
    taken,
    written: once(input.writes),
    bytes_freed: input.deletes.reduce((freed, change) => freed + change.weight, 0),
    stopped_because: stop === null ? "exhausted" : stop.because,
    resume_from: stop === null ? null : stop.resume_from,
    fault: stop === null ? null : stop.fault,
    recovered: [...input.recovered],
    idle_outcome: input.idleOutcome,
    periods: input.periods,
    stored_bytes: bytesNamedBy(input.treeEntries),
  });
}
