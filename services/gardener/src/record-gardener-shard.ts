/** How does one shard's record reach the ledger door, as the one raw file of its wake? */
import { join } from "node:path";
import { CollectionPruneRowContract } from "@idhazh/common-contracts";
import type { CollectionPruneRow } from "@idhazh/common-contracts";
import { persistLedger } from "@idhazh/ledger-file-writer";
import type { PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import { GARDENER_LEDGER } from "./declare-gardener-record";
import { SHARD_JOB } from "./declare-shard-run";
import type { ShardIdentity } from "./declare-shard-run";
import { STATE_DIRNAME } from "./name-ledger-folders";
import type { LedgerDoor } from "./read-ledger-door";

// The writer's name sits inside the unit id of every record already committed, so changing it forks every unit:
// a compaction would read a record written under one name and a record written under the other as two units of
// one wake. It names this writer and not a place in this code, so it is a protocol constant and never a knob.
export const GARDENER_RUNNER_PRODUCER = "gardener.runner";

export type ShardRecord = Readonly<{
  // The checkout the record is filed under: its `state/` folder is the ledger door's output root.
  repoRoot: string;
  // The Gardener ledger's registry entry and the writer's settings, read before the first task ran.
  door: LedgerDoor;
  identity: ShardIdentity;
  // The job that ran the rows' tasks: a shard's `run-tasks` unless the history job files its own.
  job?: typeof SHARD_JOB | "history";
  // One row for each task of the shard, in run order, a dry run's included.
  rows: readonly CollectionPruneRow[];
}>;

/**
 * File the rows as one raw file of the wake's day, and say which files went in: one, or none when the family
 * takes no new rows. This is the only writer of the Gardener's raw files, so one job's shard is one file and a
 * compaction can count on it. A paused or retired family takes no new row, for any job: the record is a row
 * nothing recorded before, so the ledger writer's own exemption of a maintenance job does not reach it, and
 * the writer is not asked.
 */
export async function recordGardenerShard(input: ShardRecord): Promise<readonly PersistedLedgerFile[]> {
  const { door, identity } = input;
  if (door.registryEntry.lifecycle_status !== "active") return [];
  const filed = await persistLedger({
    ledger: GARDENER_LEDGER,
    rowContract: CollectionPruneRowContract,
    outputRoot: join(input.repoRoot, STATE_DIRNAME),
    registryEntry: door.registryEntry,
    ledgerSettings: door.ledgerSettings,
    writerContext: {
      run_id: identity.run_id, attempt: identity.attempt, job: input.job ?? SHARD_JOB, pipeline_name: null, task_name: null,
      shard: identity.shard, producer: GARDENER_RUNNER_PRODUCER, git_sha: identity.revision,
    },
    period: { tier: "raw", covers: identity.today },
    rows: input.rows,
  });
  return filed.files;
}
