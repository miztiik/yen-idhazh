/** What does one prune of ledger days say it removed, rewrote and left? */
import type { DayRemovalFailure } from "./apply-day-removal";
import type { DayRemovalChange } from "./plan-day-removal";

export type DayRemovalReport = Readonly<{
  word: string;
  since: string;
  until: string;
  dryRun: boolean;
  outside: number;
  heldDays: number;
  resumeFrom: string | null;
  // Every planned change on a dry run, and the ones made on a live one.
  changes: readonly DayRemovalChange[];
  failure: DayRemovalFailure | null;
  shown: (path: string) => string;
}>;

/** One file a line, by name: a count says something went and nothing about what, and a person reads this first. */
export function formatDayRemovalReport(report: DayRemovalReport): string[] {
  const span = `${report.since} to ${report.until}`;
  if (report.heldDays === 0) {
    return [`${span}: ${report.word} holds no row in that range, so nothing was removed or rewritten - `
      + `its compact indexes cover ${report.outside} days outside it`];
  }
  const removed = report.changes.filter(change => change.content === null);
  const rewritten = report.changes.filter(change => change.content !== null);
  const freed = report.changes.reduce((total, change) => total + change.freed, 0);
  const [removes, rewrites] = report.dryRun ? ["would remove", "would rewrite"] : ["removed", "rewrote"];
  const lines = [
    `${span}: ${report.word} ${removes} ${removed.length} files and ${rewrites} ${rewritten.length}, `
    + `freeing ${freed} bytes, leaving the ${report.outside} days its compact indexes cover outside the range`,
    ...removed.map(change => `  remove ${report.shown(change.path)}`),
    ...rewritten.map(change => `  rewrite ${report.shown(change.path)}`),
  ];
  if (report.failure !== null) {
    lines.push(`  the pass stopped at ${report.shown(report.failure.path)}: ${report.failure.code} - `
      + "run the same command again to finish it");
  } else if (report.resumeFrom !== null) {
    lines.push(`  the ceiling stopped this pass at ${report.resumeFrom} - there is more in the range, `
      + `so run it again with --since ${report.resumeFrom}`);
  }
  if (report.dryRun) {
    lines.push("  nothing was changed - pass --no-dry-run, with --run-id and --commit, to make these changes");
  }
  return lines;
}
