/** Which of a task's folders does it walk, and which has the commit not got yet? */
import { statSync } from "node:fs";
import { join } from "node:path";
import type { TaskPolicy } from "@idhazh/common-contracts";

export type TaskFolders = Readonly<{
  // The folders the task owns that are held, in the order it walks them.
  walk: readonly string[];
  // Declared folders, owned or only read, that are not held yet: nothing has written one, so there is nothing in
  // it to walk, and a task's first write makes it.
  absent: readonly string[];
  // Every folder the task's listing answers for: all it owns or reads. A declared folder that is not held is in
  // it too and answers empty, so a task that asks about it learns there is nothing there and is not refused.
  listed: readonly string[];
}>;

function isFolder(repoRoot: string, folder: string): boolean {
  try {
    return statSync(join(repoRoot, ...folder.split("/"))).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Which folders a task walks, judged against the commit when the caller could read it. `committed` is every exact
 * folder a declaration names that the commit holds: a folder in it is walked whatever the checkout holds, because
 * a task learns its members from the commit's names and fetches only what it reads. Null means nobody could read
 * the commit, and the checkout is then taken as it stands.
 */
export function decideTaskFolders(policy: TaskPolicy, repoRoot: string, committed: ReadonlySet<string> | null): TaskFolders {
  const walk: string[] = [];
  const absent: string[] = [];
  for (const folder of [...policy.owns, ...policy.reads]) {
    const held = committed === null ? isFolder(repoRoot, folder) : committed.has(folder);
    if (!held) absent.push(folder);
    else if (policy.owns.includes(folder)) walk.push(folder);
  }
  return { walk, absent, listed: [...policy.owns, ...policy.reads] };
}
