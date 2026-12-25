/** Which files does a pass put in place and delete on disk, in the order it decided them? */
import { mkdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import type { ChangeSet } from "./declare-change-set";
import { dropEmptyDayFolders } from "./drop-empty-day-folders";

/**
 * Every write first and every delete after, so a pass stopped part way keeps a file beside the one that replaces it
 * and loses none. A deleted file takes any date folder it leaves empty with it. A dry run never calls this.
 */
export async function applyChangeSet(repoRoot: string, changes: ChangeSet): Promise<void> {
  const absolute = (path: string): string => join(repoRoot, ...path.split("/"));
  for (const { path, content } of changes.writes) {
    const target = absolute(path);
    await mkdir(dirname(target), { recursive: true });
    if ("staged" in content) await rename(absolute(content.staged), target);
    else await writeAtomically(target, content.bytes);
  }
  for (const { path } of changes.deletes) {
    await rm(absolute(path), { force: true });
    await dropEmptyDayFolders(repoRoot, path);
  }
}
