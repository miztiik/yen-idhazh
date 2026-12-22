/** Does every path a run wrote lie inside a folder its task owns? */
import { RelPathSchema } from "@idhazh/common-contracts";

// `git add` refuses to add inside the repository's own directory, and a path that names it is never a record.
const GIT_DIRECTORY = ".git";

function nests(path: readonly string[], folder: readonly string[]): boolean {
  return folder.length <= path.length && folder.every((segment, index) => segment === path[index]);
}

/**
 * True when every written path is a clean repository-relative POSIX path (no `..`, no drive letter, no
 * backslash, nothing inside `.git`) and is a declared folder or sits inside one, compared segment by
 * segment and never as a string prefix. The recorder is our own code, but what it names is committed by
 * `git add`, so the check is made on the names and not on the recorder.
 */
export function checkWrittenPathsAreOwned(written: readonly string[], owns: readonly string[]): boolean {
  const folders = owns.map(folder => folder.split("/"));
  return written.every(path => {
    if (!RelPathSchema.safeParse(path).success) return false;
    const segments = path.split("/");
    return !segments.some(segment => segment.toLowerCase() === GIT_DIRECTORY) && folders.some(folder => nests(segments, folder));
  });
}
