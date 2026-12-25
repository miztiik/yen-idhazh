/** Which changes of a planned day removal reached the disk, and where did it stop? */
import { readFile, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import { dropEmptyDayFolders } from "./drop-empty-day-folders";
import type { DayRemovalChange } from "./plan-day-removal";

export type DayRemovalFailure = Readonly<{ path: string; code: string }>;

export type DayRemovalRun = Readonly<{ done: readonly DayRemovalChange[]; failure: DayRemovalFailure | null }>;

// The code of a failed file operation, or undefined for any other fault. A write that also failed to remove its
// temporary file arrives as both errors, the write's first.
function systemCode(error: unknown): string | undefined {
  const cause = error instanceof AggregateError ? error.errors[0] : error;
  return cause instanceof Error && "code" in cause && typeof cause.code === "string" ? cause.code : undefined;
}

/**
 * Make each change in order and stop at the first one the file system refuses. A file is written whole, and every
 * date folder a delete leaves empty goes with it.
 */
export async function applyDayRemoval(stateRoot: string, changes: readonly DayRemovalChange[]): Promise<DayRemovalRun> {
  const done: DayRemovalChange[] = [];
  for (const change of changes) {
    const target = resolve(stateRoot, ...change.path.split("/"));
    try {
      if (change.content === null) {
        await unlink(target);
        done.push(change);
        await dropEmptyDayFolders(stateRoot, change.path);
      } else {
        const data = change.content instanceof Uint8Array ? change.content : await readFile(change.content.staged);
        await writeAtomically(target, data);
        done.push(change);
      }
    } catch (error) {
      const code = systemCode(error);
      if (code === undefined) throw error;
      return { done, failure: { path: change.path, code } };
    }
  }
  return { done, failure: null };
}
