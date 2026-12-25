/** How does a repository-relative path become one GET or one DELETE of the run's repository through `gh api`? */
import { checkRepositorySlug } from "./read-repository-slug";
import { deleteGithubResource, readGithubJson } from "./read-gh-response";
import type { GhRun } from "./read-gh-response";

// All a collection driver asks of GitHub. A test hands in recorded `gh api` replies at the `gh` seam below it, so
// the drivers run exactly as they ship and none of them knows which of the two is behind it.
export type CollectionApi = Readonly<{
  /** One GET, decoded. `path` is repository-relative, such as `actions/artifacts?per_page=100&page=1`; an empty path is the repository itself. */
  read: (path: string) => Promise<unknown>;
  /** One DELETE. Returns when GitHub has deleted the member. */
  remove: (path: string) => Promise<void>;
}>;

/**
 * The API of one repository, spoken through `gh`: an argument array and never a shell, with no token anywhere
 * in it. `gh` finds its own token in the environment it is run with, so this code never holds, passes, logs or
 * stores one. The slug is interpolated into every address, so it is checked as an identity here as well.
 */
export function createGhCollectionApi(options: { run: GhRun; repository: string }): CollectionApi {
  const repository = checkRepositorySlug(options.repository);
  const address = (path: string): string => (path === "" ? `repos/${repository}` : `repos/${repository}/${path}`);
  return {
    read: path => readGithubJson(options.run, address(path)),
    remove: path => deleteGithubResource(options.run, address(path)),
  };
}

/** The same API with a count of the reads made through it: what one walk of a collection read. */
export function countPagesRead(api: CollectionApi): { api: CollectionApi; pages: () => number } {
  let reads = 0;
  return {
    api: {
      read: path => {
        reads += 1;
        return api.read(path);
      },
      remove: api.remove,
    },
    pages: () => reads,
  };
}
