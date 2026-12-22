/** How does the Gardener ask GitHub for the nonrecursive tree of one git object id? */
import { TaskInputError } from "./declare-task-errors";
import { readGithubJson } from "./read-gh-response";
import type { GhRun } from "./read-gh-response";
import { readRepository } from "./read-repository-slug";
import type { TreeReader } from "./size-listed-files";

// A tree id goes into an API address, so it is checked as an identity, and so is the repository slug that the
// environment names (`readRepository`): `account/name`, and nothing that could steer the address anywhere else.
const OBJECT_ID = /^[0-9a-f]{40}$/;

/**
 * The tree reader the shard uses: `gh api` for `git/trees/<id>` of the repository the run belongs to. The
 * repository is read when the first tree is asked for, so a shard whose every file git could size never needs it.
 */
export function createGhTreeReader(options: { run: GhRun; env?: Readonly<Record<string, string | undefined>> }): TreeReader {
  return async treeId => {
    if (!OBJECT_ID.test(treeId)) throw new TaskInputError("a tree is asked for by its 40-digit object id and nothing else");
    return readGithubJson(options.run, `repos/${readRepository(options.env ?? process.env)}/git/trees/${treeId}`);
  };
}
