/** Which folders does the commit hold of what a shard's tasks own or read, and which files does it hold at the periods they name? */
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { pathsForTask, scheduledRange } from "./choose-period-inputs";
import { TaskInputError } from "./declare-task-errors";
import type { FileListing } from "./list-task-files";
import type { GardenerDeclarations } from "./read-gardener-declarations";
import { CommitCheckout, readCommitListing } from "./read-commit-listing";
import { createGitRunner } from "./run-git";
import type { TreeReader } from "./size-listed-files";

export type ShardListingInput = Readonly<{
  // The checkout, which must be at the commit the shard runs on: `HEAD` is the commit that is listed.
  root: string;
  names: readonly string[];
  declarations: GardenerDeclarations;
  catalog: LedgerCatalog;
  // The UTC day of the wake, which the periods a task reads are counted back from.
  today: string;
  // GitHub's tree metadata, asked only for a file git printed no size for.
  trees: TreeReader;
  // The most bytes the shard may download, from `max_downloaded_mb`.
  budgetBytes: number;
  // Ends the git commands this starts when the shard is cancelled.
  signal: AbortSignal;
}>;

export type ShardListing = Readonly<{
  // Every exact folder a declaration names that the commit holds. A folder it does not hold yet is absent, and a task's
  // first write makes it.
  committed: ReadonlySet<string>;
  listing: FileListing;
}>;

/**
 * Read the commit once, before any task runs: which declared folders it holds, and every file at the periods each task
 * is scheduled to read, with its size. The shard's tasks learn what exists from this and never from the disk. No file
 * is downloaded: git prints a size where the clone holds the file, and GitHub's tree metadata gives one where it does
 * not.
 */
export async function readShardListing(input: ShardListingInput): Promise<ShardListing> {
  const { root, names, declarations, catalog, today } = input;
  const policies = names.map(name => {
    const policy = declarations.tasks.get(name);
    if (policy === undefined) throw new TaskInputError(`no task is called ${name}: there is no config/gardener/${name}.json`);
    return { name, policy };
  });
  const folders = [...new Set(policies.flatMap(({ policy }) => [...policy.owns, ...policy.reads]))].sort();
  const periodPaths = policies.flatMap(({ name, policy }) => pathsForTask({ name, policy, today }, scheduledRange(name, policy, today), catalog));
  const checkout = new CommitCheckout(createGitRunner(root, { signal: input.signal }));
  const committed = await checkout.committedFolders(folders);
  const listing = await readCommitListing({
    checkout, repoRoot: root, folders, periodPaths, trees: input.trees, budget: input.budgetBytes,
  });
  return { committed, listing };
}
