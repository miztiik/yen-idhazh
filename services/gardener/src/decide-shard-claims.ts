/** Which folders may one shard's commit write into and delete from, decided from the declarations alone? */
import type { TaskPolicy } from "@idhazh/common-contracts";
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { ownedPrefixes } from "./decide-owned-folders";
import { declareGardenerRecord } from "./declare-gardener-record";
import type { LedgerName } from "./declare-task-function";
import { foldersOf, stagedPathOf } from "./name-ledger-folders";

/** One task the shard ran: its name, its own declaration and the ledgers its function says it owns. */
export type ShardTask = Readonly<{ name: string; policy: TaskPolicy; ownedLedgers: readonly LedgerName[] }>;

/** The folders a commit may change under, each list sorted and without a repeat. */
export type ShardClaims = Readonly<{ write: readonly string[]; delete: readonly string[] }>;

const sortedUnique = (paths: readonly string[]): string[] => [...new Set(paths)].sort();

/**
 * What the tasks' declarations permit, and nothing a result can widen. A shard writes into the folders its tasks own,
 * into the Gardener's own record folder, which no task owns, and into the raw folder of each ledger a task appends to.
 * It deletes only from the folders its tasks own. A task that claims a blanket state root is refused.
 */
export function decideShardClaims(tasks: readonly ShardTask[], catalog: LedgerCatalog): ShardClaims {
  const owned = tasks.flatMap(task => ownedPrefixes(task.policy, task.ownedLedgers, catalog));
  const record = stagedPathOf(declareGardenerRecord(catalog).folders);
  const appended = tasks.flatMap(task => task.policy.appends_to.map(ledger => stagedPathOf(foldersOf(catalog.require(ledger)))));
  return { write: sortedUnique([...owned, record, ...appended]), delete: sortedUnique(owned) };
}
