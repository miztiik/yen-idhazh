/** Which code serves each task of a shard, and which folders may each one change? */
import type { TaskPolicy } from "@idhazh/common-contracts";
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { GardenerTaskDiscoveryError, bindGardenerTask } from "./bind-gardener-task";
import { ownedPrefixes } from "./decide-owned-folders";
import type { GardenerTaskTables } from "./declare-gardener-tasks";
import { isServedCompactionPolicy } from "./declare-served-compaction-policy";
import type { ShardCheck } from "./declare-shard-run";
import { TaskInputError } from "./declare-task-errors";
import type { ServedTask } from "./declare-task-function";
import type { GardenerDeclarations } from "./read-gardener-declarations";

/** One task of the shard: its declaration, the code that serves it, and the folders it may change. */
export type BoundTask = Readonly<{
  name: string;
  policy: TaskPolicy;
  task: ServedTask;
  // The declared folders, each held to the ledgers the task is bound to own.
  owned: readonly string[];
}>;

/**
 * Every task of the shard bound before any of them runs. A declaration nothing serves, a task whose kind disagrees
 * with the declaration it serves, and a declaration that owns folders its task's ledgers do not are each one
 * refusal, because a task skipped is a task that silently stopped deleting. A history task rewrites history in a
 * job of its own and would only stamp the day it last ran if it ran here, so it is refused as well. So is a
 * compaction whose monthly window would drop months, since dropping them is not built and packing as if it kept
 * them would be a different job. The refusal names the task and nothing a file said. A name no declaration carries
 * is not a refusal but a caller's mistake, because the caller resolved the names from these declarations.
 */
export function bindShardTasks(
  names: readonly string[], declarations: GardenerDeclarations, tables: GardenerTaskTables, catalog: LedgerCatalog,
): { bound: readonly BoundTask[] } | { refusal: ShardCheck } {
  const bound: BoundTask[] = [];
  for (const name of names) {
    const policy = declarations.tasks.get(name);
    if (policy === undefined) throw new TaskInputError(`no task is called ${name}: there is no config/gardener/${name}.json`);
    const refusal: ShardCheck = { id: "task-not-served", task: name, path: null };
    if (policy.kind === "history") return { refusal };
    // A compaction of trial roots runs one pass for each root, each under that root's own ledger folders. That pass
    // is not built yet, and running the task once would pack the production ledger in place of the trial ones.
    if (policy.kind === "compaction" && (policy.state_roots.length !== 1 || policy.state_roots[0] !== "state")) return { refusal };
    if (policy.kind === "compaction" && !isServedCompactionPolicy(policy)) return { refusal };
    try {
      const task = bindGardenerTask(name, policy.kind, tables);
      bound.push({ name, policy, task, owned: ownedPrefixes(policy, task.ownedLedgers, catalog) });
    } catch (error) {
      if (error instanceof GardenerTaskDiscoveryError || error instanceof TaskInputError) return { refusal };
      throw error;
    }
  }
  return { bound };
}
