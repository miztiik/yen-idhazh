/** Which rules must one wake's task declarations keep, between themselves and against the committed knobs? */
import type { TaskPolicy } from "@idhazh/common-contracts";
import { checkCompaction } from "./check-compaction-declaration";
import { checkFolderClaims } from "./check-folder-claims";
import { checkConsoleReach, checkPictureWindow, checkReaderFloors } from "./check-reader-windows";
import { checkSeries } from "./check-series-declarations";
import type { DeclarationFacts } from "./read-declaration-facts";
import { refuseTask } from "./refuse-task-declaration";

/** Refuse the first rule the set breaks, naming the declaration that breaks it. `tasks` is in sorted order. */
export function checkDeclarationSet(tasks: ReadonlyMap<string, TaskPolicy>, facts: DeclarationFacts): void {
  checkFolderClaims(tasks, facts.ownedFiles);
  checkReaderFloors(tasks, facts.app, facts.catalog);
  const series = checkSeries(tasks);
  checkConsoleReach(tasks, series, facts.console, facts.catalog);
  checkPictureWindow(tasks, facts.app);
  for (const [name, policy] of tasks) {
    if (policy.kind === "compaction") checkCompaction(name, policy, { tasks, series, console: facts.console, catalog: facts.catalog });
    // A collection task owns no folder, so its file name is what keeps two tasks off one collection.
    if (policy.kind === "collection" && name !== policy.collection) throw refuseTask(name, "collection-misnamed");
  }
}
