/** Does every window keep the days a reader's knob, a console read or a published page still opens? */
import { DAYS_PER_PICTURE_MONTH } from "@idhazh/common-contracts";
import type { CompactionPolicy, RetentionPolicy, TaskPolicy, TaskWindow } from "@idhazh/common-contracts";
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { keeps, reaches, sameWindow } from "./compare-retention-reach";
import type { SeriesWindows } from "./check-series-declarations";
import { FULL_GRAIN_SERIES } from "./declare-retention-series";
import type { LedgerName } from "./declare-task-function";
import { monthsAWindowCanTouch } from "./measure-month-spans";
import { compactionTaskName } from "./name-compaction-task";
import { STATE_DIRNAME } from "./name-ledger-folders";
import { registeredEntry } from "./read-ledger-catalog";
import type { AppKnobs, ConsoleKnobs } from "./read-declaration-facts";
import { refuseTask } from "./refuse-task-declaration";

// The knob that says how many days back a reader opens each ledger. A negative count reads every day.
const READER_FLOORS: readonly (readonly [LedgerName, (app: AppKnobs) => number])[] = [
  ["seen", app => app.collect.seen_window_days],
  ["counterfactual-scores", app => app.lens_weights.window_days],
  ["published", app => app.collect.published_window_days],
  ["holdout-pairs", app => app.similarity.holdout_reach_days],
];
// What the widest console read can still open: a ledger whose month files it reads, and a series of a task.
const CONSOLE_READ_LEDGERS: readonly LedgerName[] = ["feed-health"];
const CONSOLE_READ_SERIES: readonly (readonly [string, string])[] = [["telemetry-aggregate", FULL_GRAIN_SERIES]];
// The tasks that delete what the archive page promises to keep for `retention.image_months`, counted as
// thirty days a month: the arithmetic the promise was first made in.
const PICTURE_WINDOW_TASKS = ["digest-fragments", "visual-prune"] as const;

type Governing = readonly [string, RetentionPolicy | CompactionPolicy];

/** The one declaration that says how long this ledger is kept now: its compaction, else the retention that owns it. */
function governing(ledger: LedgerName, tasks: ReadonlyMap<string, TaskPolicy>, catalog: LedgerCatalog): Governing | undefined {
  const name = compactionTaskName(ledger, catalog);
  const compaction = tasks.get(name);
  if (compaction?.kind === "compaction" && compaction.ledger === ledger) return [name, compaction];
  const folder = `${STATE_DIRNAME}/${registeredEntry(catalog, ledger).prefix}`;
  for (const [task, policy] of tasks) {
    if (policy.kind === "retention" && policy.owns.includes(folder)) return [task, policy];
  }
  return undefined;
}

const daysBack = (days: number): TaskWindow => days < 0 ? { unit: "forever" } : { unit: "days", value: days };

export function checkReaderFloors(tasks: ReadonlyMap<string, TaskPolicy>, app: AppKnobs, catalog: LedgerCatalog): void {
  for (const [ledger, knob] of READER_FLOORS) {
    const held = governing(ledger, tasks, catalog);
    if (held && !keeps(held[1], daysBack(knob(app)))) throw refuseTask(held[0], "window-under-reader-days");
  }
}

export function checkConsoleReach(
  tasks: ReadonlyMap<string, TaskPolicy>, series: SeriesWindows, console: ConsoleKnobs, catalog: LedgerCatalog,
): void {
  const floor: TaskWindow = { unit: "months", value: monthsAWindowCanTouch(console.max_window_days) };
  for (const ledger of CONSOLE_READ_LEDGERS) {
    const held = governing(ledger, tasks, catalog);
    if (held && !keeps(held[1], floor)) throw refuseTask(held[0], "window-under-console-read");
  }
  for (const [name, seriesName] of CONSOLE_READ_SERIES) {
    const kept = series.get(name)?.[seriesName];
    if (kept && !reaches(kept, floor)) throw refuseTask(name, "window-under-console-read");
  }
}

export function checkPictureWindow(tasks: ReadonlyMap<string, TaskPolicy>, app: AppKnobs): void {
  const months = app.retention.image_months;
  const stated = daysBack(months < 0 ? -1 : months * DAYS_PER_PICTURE_MONTH);
  for (const name of PICTURE_WINDOW_TASKS) {
    const policy = tasks.get(name);
    if (policy && !sameWindow(policy.window, stated)) throw refuseTask(name, "picture-window-not-stated");
  }
}
