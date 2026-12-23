/** Which function serves each declaration of one shard, with the collection tasks built for this run's environment? */
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { createCollectionPruneTask } from "./create-collection-prune-task";
import { GARDENER_TASKS } from "./declare-gardener-tasks";
import type { GardenerTaskTables } from "./declare-gardener-tasks";
import type { ServedTask } from "./declare-task-function";

export type ShardTaskEnvironment = Readonly<{
  catalog: LedgerCatalog;
  // The run's environment, which `gh` finds its token in and the collection tasks find their repository in.
  env: Readonly<Record<string, string | undefined>>;
  // How long one request to GitHub may take, from the Gardener config. The tasks never read config themselves.
  githubTimeoutMs: number;
  // Ends a request to GitHub that is in flight when the shard is cancelled.
  signal: AbortSignal;
}>;

/**
 * Every task a declaration may name in this build, for this run. The retention tasks and the compaction task are the
 * same for every run. A collection task is built here instead, because it captures what it needs from the run: the
 * environment `gh` reads, the timeout the config gives a request, the signal that cancels it and the sink its own
 * events go to. One function serves every `collection` declaration, as it does in Python.
 */
export function createShardTaskTable(environment: ShardTaskEnvironment): GardenerTaskTables {
  const { catalog, env, githubTimeoutMs, signal } = environment;
  const collection: ServedTask = {
    kind: "collection",
    // A collection task takes GitHub's members and files none of this repository's: it owns no ledger's folders.
    ownedLedgers: [],
    run: (context, emit) => createCollectionPruneTask({ emit, catalog, env, timeoutMs: githubTimeoutMs, signal })(context),
  };
  return { named: GARDENER_TASKS.named, shared: { ...GARDENER_TASKS.shared, collection } };
}
