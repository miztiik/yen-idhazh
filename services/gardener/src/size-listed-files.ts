/** How heavy is each file the commit holds, from git where the clone holds the file and from GitHub's tree metadata where it never downloaded it? */
import { TaskInputError } from "./declare-task-errors";

/** One file `git ls-tree -r -l` named: its path, its blob id, and its size when git knew it. Null when the clone never downloaded the file. */
export type TreeEntry = Readonly<{ path: string; blob: string; size: number | null }>;

/**
 * The one call the size reader makes of GitHub: the nonrecursive tree of one object id. The reader takes only a
 * validated id, never a path, so nothing fetched can steer the request; it answers with GitHub's own JSON.
 */
export type TreeReader = (treeId: string) => Promise<unknown>;

// A git object id as `git ls-tree` prints it: forty lowercase hex digits. A tree id is put into an API address,
// so it is checked as an identity first.
const OBJECT_ID = /^[0-9a-f]{40}$/;

/** Every file in what `git ls-tree -r -l -z` printed. A submodule is not a file. */
export function parseTree(printed: string): TreeEntry[] {
  const entries: TreeEntry[] = [];
  for (const record of printed.split("\0")) {
    if (record === "") continue;
    const tab = record.indexOf("\t");
    const described = (tab < 0 ? "" : record.slice(0, tab)).split(/\s+/);
    if (tab < 0 || described.length !== 4) throw new TaskInputError("git printed a tree entry this reader cannot read");
    const [, kind, blob, size] = described as [string, string, string, string];
    if (kind === "blob") entries.push({ path: record.slice(tab + 1), blob, size: /^[0-9]+$/.test(size) ? Number(size) : null });
  }
  return entries;
}

const parentOf = (path: string): string => {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "." : path.slice(0, slash);
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Size the named blobs from one nonrecursive request per parent tree. `parentIds` is the commit's tree id for
 * each parent folder the unsized files sit in. A reply that is not the complete tree asked for is refused.
 */
export async function sizesFromGithub(
  read: TreeReader, entries: Iterable<TreeEntry>, parentIds: ReadonlyMap<string, string>,
): Promise<Map<string, number>> {
  const byTree = new Map<string, Set<string>>();
  for (const entry of entries) {
    const parent = parentOf(entry.path);
    const id = parentIds.get(parent);
    if (id === undefined || !OBJECT_ID.test(id)) throw new TaskInputError(`${parent} has no valid Git tree id for ${entry.path}`);
    const blobs = byTree.get(id) ?? new Set<string>();
    blobs.add(entry.blob);
    byTree.set(id, blobs);
  }
  const sizes = new Map<string, number>();
  for (const id of [...byTree.keys()].sort()) {
    const reply = await read(id);
    const children = isRecord(reply) ? reply.tree : undefined;
    if (!isRecord(reply) || reply.sha !== id || reply.truncated !== false || !Array.isArray(children)) {
      throw new TaskInputError(`GitHub did not return the complete tree ${id}`);
    }
    const blobs = byTree.get(id) ?? new Set<string>();
    for (const child of children) {
      if (!isRecord(child)) throw new TaskInputError(`GitHub returned an invalid entry in tree ${id}`);
      const blob = child.sha;
      if (child.type !== "blob" || typeof blob !== "string" || !blobs.has(blob)) continue;
      const size = child.size;
      if (typeof size !== "number" || !Number.isInteger(size) || size < 0) {
        throw new TaskInputError(`GitHub did not report a valid size for blob ${blob}`);
      }
      sizes.set(blob, size);
    }
  }
  return sizes;
}

/**
 * Each file's size: git's where it printed one, else GitHub's for the file's blob. A file neither can size is
 * refused by name, because a weight that skipped it would read low and say nothing.
 */
export function sizesOf(entries: Iterable<TreeEntry>, githubSizes: ReadonlyMap<string, number>): Map<string, number> {
  const sizes = new Map<string, number>();
  for (const entry of entries) {
    const size = entry.size ?? githubSizes.get(entry.blob);
    if (size === undefined) {
      throw new TaskInputError(
        `${entry.path} has no size: this clone never downloaded blob ${entry.blob}, and GitHub's tree metadata did not report it`,
      );
    }
    sizes.set(entry.path, size);
  }
  return sizes;
}
