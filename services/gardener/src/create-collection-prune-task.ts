/** How does the shard build the collection task for the environment of this run? */
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { createGhCollectionApi } from "./create-github-collection-api";
import type { EmitGardenerEvent } from "./declare-gardener-event-sink";
import type { TaskContext } from "./declare-task-context";
import type { Pass } from "./declare-task-pass";
import { createGhRunner } from "./read-gh-response";
import type { GhRun } from "./read-gh-response";
import { readRepository } from "./read-repository-slug";
import { runCollectionPrune } from "./run-collection-prune";

export type CollectionPruneEdge = Readonly<{
  emit: EmitGardenerEvent;
  catalog: LedgerCatalog;
  // The run's environment, taken once from the process by whoever builds the task. Only the repository is read
  // from it, and `gh` is run with it so that `gh` can find its own token. The token is never read here.
  env: Readonly<Record<string, string | undefined>>;
}> & (
  // The `gh` a test records, or the one a shard built with the timeout its own configuration names.
  | Readonly<{ run: GhRun }>
  // No `gh` handed in: the real one is built here, ended by this timeout in milliseconds and by this signal. The
  // timeout is the caller's, so no value of it is written in this code.
  | Readonly<{ timeoutMs: number; signal?: AbortSignal }>
);

/**
 * The collection task for one run: a function of the task's context. The repository is read from the environment
 * and checked as an identity when the task runs, before any request is made, so a missing or malformed one fails
 * this task by the name of the variable to set and its siblings still run.
 */
export function createCollectionPruneTask(edge: CollectionPruneEdge): (context: TaskContext) => Promise<Pass> {
  const run = "run" in edge
    ? edge.run
    : createGhRunner({ timeoutMs: edge.timeoutMs, env: edge.env, ...(edge.signal === undefined ? {} : { signal: edge.signal }) });
  return async context => runCollectionPrune(context, {
    api: createGhCollectionApi({ run, repository: readRepository(edge.env) }), catalog: edge.catalog, emit: edge.emit,
  });
}
