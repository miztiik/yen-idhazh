/** Which empty folders does a deleted trial file leave behind, up to its trial root, and are they removed? */
import { TaskInputError } from "./declare-task-errors";
import { removeFolderIfEmpty } from "./remove-folder-if-empty";

// A trial root mirrors `state/`, so a pass that only ever deleted files would leave the count of folders under it
// rising for ever. Every folder from the file's own up to and including the trial root is tried, deepest first, so
// a root whose last file went is taken away with it. Nothing above the root is touched, and a folder that still holds
// anything stays.

/** Remove every folder `deletedPath` (repository-relative, POSIX, inside `root`) left empty, as far up as `root` itself. */
export async function dropEmptyTrialFolders(repoRoot: string, root: string, deletedPath: string): Promise<void> {
  if (!deletedPath.startsWith(`${root}/`)) throw new TaskInputError("a deleted file is outside the trial root it is tidied under");
  const rootDepth = root.split("/").length;
  const segments = deletedPath.split("/").slice(0, -1);
  while (segments.length >= rootDepth) {
    await removeFolderIfEmpty(repoRoot, segments.join("/"));
    segments.pop();
  }
}
