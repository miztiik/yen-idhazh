/** Which paths may one Gardener task list for its named period window? */
import type { RetentionPolicy, TaskPolicy } from "@idhazh/common-contracts";
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { TaskInputError } from "./declare-task-errors";
import {
  LEDGER_FILE_FORMATS, compactIndexPathsOf, compactPathOf, doorLedgerAt, foldersOf,
} from "./name-ledger-folders";
import type { LedgerFolders } from "./name-ledger-folders";
import {
  addUtcDays, daysInMonth, isMonthStem, isUtcDay, monthsBefore, monthsBetween, oldestMonthKept,
} from "./name-utc-periods";

// Task declarations own stable roots. The task's window chooses the periods below those roots, so neither a
// publisher nor a local run discovers older siblings. A compaction has no window: it is handed its ledger's marks
// alone, and each of its steps names the periods it chooses as it runs. Every path here is repository-relative and POSIX.

// How many earlier periods a scheduled retention pass also examines when its declaration names no `lookback`: a
// week of days, or two months. They mirror the defaults the declarations were written against.
export const DEFAULT_DAY_LOOKBACK_PERIODS = 7;
export const DEFAULT_MONTH_LOOKBACK_PERIODS = 2;

// A day window counts back `value - 1` days from today to the oldest day kept, except for the two tasks whose
// reader keeps today and the window's days before it. A convention of those readers, kept as it was.
const WINDOWS_KEEPING_TODAY_AND_THE_DAYS_BEFORE: ReadonlySet<string> = new Set(["digest-fragments", "visual-prune"]);

const daysBackToOldestKept = (value: number, name: string): number => (WINDOWS_KEEPING_TODAY_AND_THE_DAYS_BEFORE.has(name) ? value : value - 1);

function lookbackOf(policy: RetentionPolicy): number {
  if (policy.lookback !== null) return policy.lookback;
  return policy.window.unit === "months" ? DEFAULT_MONTH_LOOKBACK_PERIODS : DEFAULT_DAY_LOOKBACK_PERIODS;
}

// The task's expired days and its configured lookback, oldest first.
function dayWindow(name: string, policy: RetentionPolicy, today: string): [string, string] {
  if (policy.window.unit !== "days") throw new TaskInputError(`${name} does not have a day window`);
  const last = addUtcDays(today, -daysBackToOldestKept(policy.window.value, name) - 1);
  return [addUtcDays(last, -lookbackOf(policy)), last];
}

// The expired months and their configured lookback, oldest first.
function monthWindow(policy: RetentionPolicy, today: string): [string, string] {
  if (policy.window.unit !== "months") throw new TaskInputError("this task does not have a month window");
  const months = monthsBefore(oldestMonthKept(today, policy.window.value), lookbackOf(policy) + 1);
  return [months[0] ?? "", months.at(-1) ?? ""];
}

/**
 * The fixed period range this scheduled retention task may read, or null for any other kind. A compaction has
 * none: each of its steps chooses its own periods from its ledger's marks.
 */
export function scheduledRange(name: string, policy: TaskPolicy, today: string): [string, string] | null {
  if (policy.kind !== "retention") return null;
  switch (policy.window.unit) {
    case "days": return dayWindow(name, policy, today);
    case "months": return monthWindow(policy, today);
    case "forever": return null;
  }
}

/** Expand one inclusive date or month range into its named periods: every day of it, and every month it touches. */
export function periodsInRange(range: readonly [string, string]): { days: string[]; months: string[] } {
  const [first, last] = range;
  if (isMonthStem(first) && isMonthStem(last)) {
    const months = monthsBetween(first, last);
    return { days: months.flatMap(month => Array.from({ length: daysInMonth(month) }, (_unused, offset) => `${month}-${String(offset + 1).padStart(2, "0")}`)), months };
  }
  if (isMonthStem(first) || isMonthStem(last)) throw new TaskInputError("range endpoints must both be UTC dates or both be YYYY-MM months");
  if (!isUtcDay(first) || !isUtcDay(last) || first > last) throw new TaskInputError("day range endpoints must be ordered YYYY-MM-DD dates");
  const days: string[] = [];
  for (let day = first; day <= last; day = addUtcDays(day, 1)) days.push(day);
  return { days, months: [...new Set(days.map(day => day.slice(0, 7)))].sort() };
}

const dayFolder = (root: string, day: string): string => `${root}/${day.slice(0, 4)}/${day.slice(5, 7)}/${day.slice(8, 10)}`;

// Named day and month paths in the dated-tree layouts a retention task walks.
function datedPaths(root: string, days: readonly string[], months: readonly string[], monthly: boolean): Set<string> {
  const paths = new Set<string>();
  if (monthly) {
    for (const month of months) {
      const folder = `${root}/${month.slice(0, 4)}/${month.slice(5, 7)}`;
      for (const path of [folder, `${root}/${month}.csv`, `${root}/${month}.json`, `${root}/${month}.parquet`, `${folder}.parquet`]) paths.add(path);
    }
  } else {
    for (const day of days) {
      const folder = dayFolder(root, day);
      for (const path of [folder, `${folder}.json`, `${folder}.jsonl`, `${folder}.parquet`]) paths.add(path);
    }
  }
  return paths;
}

// Which tier of the ledger door a folder is, and what lies after it: `state/raw/<prefix>` or `state/compact/<prefix>`.
// A folder anywhere else is no ledger's, and is walked as the dated tree it is.
function tierOf(folder: string): { tier: "raw" | "compact"; suffix: string[] } | null {
  const [state, tier, ...suffix] = folder.split("/");
  return state === "state" && (tier === "raw" || tier === "compact") ? { tier, suffix } : null;
}

// Named ledger periods plus the compact indexes.
function ledgerPaths(folder: string, tier: "raw" | "compact", folders: LedgerFolders, days: readonly string[], months: readonly string[], monthly: boolean): Set<string> {
  const paths = new Set<string>();
  if (tier === "raw") {
    if (monthly) for (const month of months) paths.add(`${folder}/${month.slice(0, 4)}/${month.slice(5, 7)}`);
    else for (const day of days) paths.add(dayFolder(folder, day));
    return paths;
  }
  if (monthly) {
    for (const month of months) {
      paths.add(`${folder}/daily/${month.slice(0, 4)}/${month.slice(5, 7)}`);
      for (const format of LEDGER_FILE_FORMATS) paths.add(compactPathOf(folders, "monthly", month, format));
    }
  } else {
    for (const day of days) for (const format of LEDGER_FILE_FORMATS) paths.add(compactPathOf(folders, "daily", day, format));
  }
  for (const year of [...new Set(months.map(month => month.slice(0, 4)))].sort()) {
    for (const format of LEDGER_FILE_FORMATS) paths.add(compactPathOf(folders, "yearly", year, format));
  }
  for (const path of compactIndexPathsOf(folders)) paths.add(path);
  return paths;
}

export type TaskPeriodInput = Readonly<{ name: string; policy: TaskPolicy; today: string }>;

/**
 * The exact period roots this task may list, each one file or one named period, sorted. A compaction lists its
 * ledger's marks and nothing else, whatever the range: each of its steps names the periods it chooses as it runs.
 * Any other task lists, for each folder it owns or reads, the days or months of its range in the layouts a
 * dated tree has, and for a door ledger's folder the ledger's own periods and its marks.
 */
export function pathsForTask(task: TaskPeriodInput, periodRange: readonly [string, string] | null, catalog: LedgerCatalog): string[] {
  const { name, policy, today } = task;
  if (policy.kind === "compaction") {
    const entry = catalog.require(policy.ledger);
    const marks = new Set<string>();
    for (const root of policy.state_roots) {
      if (root !== "state" && !root.startsWith("state/")) throw new TaskInputError(`${root} is not a state root: a compaction's roots are state or a folder below it`);
      for (const path of compactIndexPathsOf(foldersOf(entry, root.split("/").slice(1)))) marks.add(path);
    }
    return [...marks].sort();
  }
  if (periodRange === null) return [];
  const { days, months } = periodsInRange(periodRange);
  const monthly = isMonthStem(periodRange[0]);
  const paths = new Set<string>();
  for (const folder of [...policy.owns, ...policy.reads]) {
    if (name === "visual-prune" && policy.kind === "retention" && policy.window.unit === "days") {
      const firstKept = addUtcDays(today, -policy.window.value);
      for (const path of datedPaths(folder, [firstKept], [firstKept.slice(0, 7)], false)) paths.add(path);
    }
    const tier = tierOf(folder);
    const door = tier === null ? undefined : doorLedgerAt(catalog, tier.suffix);
    const added = tier === null || door === undefined
      ? datedPaths(folder, days, months, monthly)
      : ledgerPaths(folder, tier.tier, foldersOf(door), days, months, monthly);
    for (const path of added) paths.add(path);
  }
  return [...paths].sort();
}
