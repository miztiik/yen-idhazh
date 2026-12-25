/** What does the commit hold at each path a shard changes: the mode and object of a file, or nothing? */
import { TaskInputError } from "./declare-task-errors";
import { pathspecBatches } from "./read-commit-listing";
import { runGitChecked } from "./run-git";
import type { RunGit } from "./run-git";

/** What one commit holds at a path. A path that holds a folder or a link reads as its own mode, so the caller can refuse it. */
export type OperationBaseline = Readonly<{ mode: string; oid: string }>;

// The part of a `git ls-tree -z` row before its tab: mode, type and object. The type is not read, because the mode
// already tells a folder (040000) or a submodule (160000) from a file.
const ROW = /^(\d{6}) (?:blob|tree|commit) ([0-9a-f]{40}|[0-9a-f]{64})$/;

/**
 * The baseline of each of these paths in the tree of `revision`, null for a path the commit does not hold, read in groups
 * of named pathspecs that keep each command below the host's process limit. It reads trees and never file contents, so a
 * partial clone downloads nothing for it. The paths must not hold one another: git lists the siblings of a folder it is
 * also asked for a file inside, so a set of paths that nest has to be refused before it is read.
 */
export async function readOperationBaselines(
  run: RunGit, revision: string, paths: readonly string[],
): Promise<ReadonlyMap<string, OperationBaseline | null>> {
  const asked = new Set(paths);
  const found = new Map<string, OperationBaseline>();
  for (const batch of pathspecBatches(paths)) {
    for (const row of (await runGitChecked(run, ["ls-tree", "-z", revision, "--", ...batch])).split("\0")) {
      if (row === "") continue;
      const tab = row.indexOf("\t");
      const cells = tab < 0 ? null : ROW.exec(row.slice(0, tab));
      if (cells === null) throw new TaskInputError("git printed a tree entry this reader cannot read");
      const path = row.slice(tab + 1);
      if (asked.has(path)) found.set(path, { mode: cells[1] ?? "", oid: cells[2] ?? "" });
    }
  }
  return new Map([...asked].sort().map(path => [path, found.get(path) ?? null]));
}
