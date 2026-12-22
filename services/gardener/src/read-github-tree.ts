/** How does the Gardener ask GitHub for the nonrecursive tree of one git object id? */
import { TaskInputError } from "./declare-task-errors";
import { readGithubJson } from "./read-gh-response";
import type { GhRun } from "./read-gh-response";
import type { TreeReader } from "./size-listed-files";

// A tree id goes into an API address, so it is checked as an identity, and so is the repository slug that the
// environment names: `account/name`, and nothing that could steer the address anywhere else.
const OBJECT_ID = /^[0-9a-f]{40}$/;
const REPOSITORY = /^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/;

// The variable Actions sets to `account/name` for every run.
const REPOSITORY_VARIABLE = "GITHUB_REPOSITORY";

function readRepository(env: Readonly<Record<string, string | undefined>>): string {
  const repository = env[REPOSITORY_VARIABLE] ?? "";
  if (repository === "") {
    throw new TaskInputError(
      `${REPOSITORY_VARIABLE} is not set, so no repository is named. Actions sets it for every run; a person running a task by hand exports it as account/name`,
    );
  }
  // A segment of `.` or `..` would climb out of the repository's address.
  if (!REPOSITORY.test(repository) || repository.split("/").some(segment => segment === "." || segment === "..")) {
    throw new TaskInputError("a repository is named account/name. It is interpolated into an API address, so it is checked as an identity rather than trusted");
  }
  return repository;
}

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
