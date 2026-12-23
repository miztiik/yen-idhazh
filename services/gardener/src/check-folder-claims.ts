/** Does each task own folders that no other task owns, and does it own folders only? */
import type { TaskPolicy } from "@idhazh/common-contracts";
import { containsPath } from "./decide-owned-folders";
import { refuseTask } from "./refuse-task-declaration";

const overlaps = (left: readonly string[], right: readonly string[]): boolean =>
  left.some(mine => right.some(theirs => containsPath(mine, theirs) || containsPath(theirs, mine)));

/**
 * Every status takes part: a paused task still owns what it owns, and a retired one keeps its claim so its
 * window stays readable after its tree has moved. The refusal names the first of the pair in sorted order.
 * A shard lists the files under each owned folder, so an owned file would list none.
 */
export function checkFolderClaims(tasks: ReadonlyMap<string, TaskPolicy>, ownedFiles: ReadonlySet<string>): void {
  const declared = [...tasks];
  declared.forEach(([name, policy], index) => {
    if (declared.slice(index + 1).some(([, other]) => overlaps(policy.owns, other.owns))) {
      throw refuseTask(name, "folder-owned-twice");
    }
  });
  for (const [name, policy] of declared) {
    if (policy.owns.some(folder => ownedFiles.has(folder))) throw refuseTask(name, "owns-a-file");
  }
}
