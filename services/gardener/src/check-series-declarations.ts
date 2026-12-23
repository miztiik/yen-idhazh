/** Does each task that keeps series name every series it keeps, with windows that agree? */
import type { TaskPolicy, TaskWindow } from "@idhazh/common-contracts";
import { outlives, sameWindow } from "./compare-retention-reach";
import { FULL_GRAIN_SERIES, SERIES_KEEPERS } from "./declare-retention-series";
import { refuseTask } from "./refuse-task-declaration";

export type SeriesWindows = ReadonlyMap<string, Readonly<Record<string, TaskWindow>>>;

/** The series windows of each series keeper the set declares, by task name. */
export function checkSeries(tasks: ReadonlyMap<string, TaskPolicy>): SeriesWindows {
  for (const [name, policy] of tasks) {
    if (policy.kind === "retention" && Object.keys(policy.series ?? {}).length > 0 && !Object.hasOwn(SERIES_KEEPERS, name)) {
      throw refuseTask(name, "series-on-another-task");
    }
  }
  const windows = new Map<string, Readonly<Record<string, TaskWindow>>>();
  for (const [name, keeper] of Object.entries(SERIES_KEEPERS)) {
    const policy = tasks.get(name);
    if (policy === undefined) continue;
    const series = (policy.kind === "retention" && policy.series) || {};
    if (Object.keys(series).sort().join() !== Object.keys(keeper.series).sort().join()) {
      throw refuseTask(name, "series-not-the-tasks-trees");
    }
    // The task's window is its full-grain series, so one number is never spelled twice with room to disagree.
    if (!sameWindow(series[FULL_GRAIN_SERIES]!, policy.window)) throw refuseTask(name, "window-not-full-grain");
    // A whole month is summarised before its files go, and a ceiling could stop a pass part way through one.
    if (policy.max_deletes_per_run !== null) throw refuseTask(name, "ceiling-with-series");
    if (!outlives(series[keeper.summary]!, series[FULL_GRAIN_SERIES]!)) throw refuseTask(name, "summary-not-longer");
    windows.set(name, series);
  }
  return windows;
}
