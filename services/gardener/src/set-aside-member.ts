/** How is a member no pack can read moved out of its raw day folder, with no byte lost? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ChangeSet } from "./declare-change-set";
import { TaskInputError } from "./declare-task-errors";
import { STATE_DIRNAME, rawRootOf, type LedgerFolders } from "./name-ledger-folders";

// Beside the year folders under the raw root, so no day walk reads it: the layout Python and the data explorer read.
export const SET_ASIDE_DIRNAME = "set-aside";

export async function setAsideMember(input: Readonly<{ repoRoot: string; folders: LedgerFolders; changes: ChangeSet; path: string }>): Promise<void> {
  const { repoRoot, folders, changes, path } = input;
  const prefix = `${STATE_DIRNAME}/`;
  if (!path.startsWith(prefix)) throw new TaskInputError(`${path} is not under ${prefix}, so it has no place to be set aside`);
  changes.write(`${rawRootOf(folders)}/${SET_ASIDE_DIRNAME}/${path.slice(prefix.length)}`, { bytes: await readFile(join(repoRoot, path)) });
  changes.delete(path, 0);
  changes.setAside(path);
}
