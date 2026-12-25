/** Which files lie at or under these named period paths on disk, and what does each weigh? */
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { TaskInputError } from "./declare-task-errors";

/** Whether a repository path is canonical: relative, POSIX, with no empty, `.` or `..` segment. */
export function isCanonicalRepoPath(path: string): boolean {
  return path !== "" && !path.startsWith("/") && !path.includes("\\") && !path.includes("\0")
    && path.split("/").every(segment => segment !== "" && segment !== "." && segment !== "..");
}

const byPath = (left: [string, number], right: [string, number]): number => (left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0);

async function weighUnder(repoRoot: string, relative: string, sizes: Map<string, number>): Promise<void> {
  for (const entry of await readdir(join(repoRoot, ...relative.split("/")), { withFileTypes: true })) {
    const child = `${relative}/${entry.name}`;
    const info = await lstat(join(repoRoot, ...child.split("/")));
    if (info.isSymbolicLink()) throw new TaskInputError(`${relative} contains a linked member`);
    if (info.isDirectory()) await weighUnder(repoRoot, child, sizes);
    else if (info.isFile()) sizes.set(child, info.size);
  }
}

/**
 * Every file at or under these repository paths, weighed on disk, in path order. A path that is not there
 * names nothing. A link anywhere on the way, a parent that is not a directory, or a path that is neither a
 * regular file nor a folder is refused by name. This walks only the named day, month or run-directory paths
 * it is handed, never a folder nobody named.
 */
export async function weighDiskPaths(repoRoot: string, names: Iterable<string>): Promise<Map<string, number>> {
  const sizes = new Map<string, number>();
  for (const name of [...new Set(names)].sort()) {
    if (!isCanonicalRepoPath(name)) throw new TaskInputError("a named period path must be canonical and relative");
    const parts = name.split("/");
    let current = repoRoot;
    let info: Awaited<ReturnType<typeof lstat>> | null = null;
    for (const [index, part] of parts.entries()) {
      current = join(current, part);
      try {
        info = await lstat(current);
      } catch (error) {
        if (error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR")) {
          info = null;
          break;
        }
        throw error;
      }
      if (info.isSymbolicLink()) throw new TaskInputError(`${name} has a linked ancestor or member`);
      if (index < parts.length - 1 && !info.isDirectory()) throw new TaskInputError(`${name} has a parent that is not a directory`);
    }
    if (info === null) continue;
    if (info.isFile()) sizes.set(name, info.size);
    else if (info.isDirectory()) await weighUnder(repoRoot, name, sizes);
    else throw new TaskInputError(`${name} is not a regular named period file or directory`);
  }
  return new Map([...sizes].sort(byPath));
}
