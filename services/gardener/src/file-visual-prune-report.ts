/** How does one visual-prune report reach the ledger door, as a raw file of the wake's day? */
import { join } from "node:path";
import { VisualPruneRowContract } from "@idhazh/common-contracts";
import type { VisualPruneRow } from "@idhazh/common-contracts";
import { persistLedger } from "@idhazh/ledger-file-writer";
import type { TaskContext } from "./declare-task-context";
import { STATE_DIRNAME } from "./name-ledger-folders";
import { readLedgerDoor } from "./read-ledger-door";
import type { LedgerDoor } from "./read-ledger-door";

// The ledger this report is filed into, which the task's declaration `appends_to`.
export const VISUAL_PRUNES_LEDGER = "visual-prunes";
// The committed config folder, which names itself nowhere: the repository's layout, not a knob.
const CONFIG_FOLDER = "config";

// The writer's name is part of the report's unit id and of the envelope every reader of the ledger verifies, so it
// stays what the pass that first filed these reports wrote. It names the task, not a place in this code.
export const VISUAL_PRUNE_PRODUCER = "gardener.tasks.visual_prune";

/** The registry entry and writer settings the report is filed with, read from the config of the checkout the task works in. */
export function readVisualPruneDoor(context: TaskContext): Promise<LedgerDoor> {
  return readLedgerDoor(join(context.repo_root, CONFIG_FOLDER), VISUAL_PRUNES_LEDGER);
}

/**
 * File the report row under the wake's day and return where it went, repository-relative and POSIX: one path, or
 * none when the ledger's family takes no new rows. A paused or retired family writes nothing, whatever job asks,
 * because a report nothing recorded before is a new row even when the job that files it maintains other rows.
 */
export async function fileVisualPruneReport(context: TaskContext, row: VisualPruneRow, door: LedgerDoor): Promise<string[]> {
  if (door.registryEntry.lifecycle_status !== "active") return [];
  const filed = await persistLedger({
    ledger: VISUAL_PRUNES_LEDGER,
    rowContract: VisualPruneRowContract,
    outputRoot: join(context.repo_root, STATE_DIRNAME),
    writerContext: {
      run_id: context.run_id, attempt: context.attempt, job: context.job, pipeline_name: null, task_name: null,
      shard: context.shard, producer: VISUAL_PRUNE_PRODUCER, git_sha: context.git_sha,
    },
    registryEntry: door.registryEntry,
    ledgerSettings: door.ledgerSettings,
    period: { tier: "raw", covers: row.date },
    rows: [row],
  });
  if (filed.status !== "written" || filed.files.length !== 1) {
    throw new Error(`the ledger door filed ${filed.files.length} reports for one pass, and a pass files exactly one`);
  }
  // The door names each file below the state root it was given.
  return filed.files.map(file => `${STATE_DIRNAME}/${file.path}`);
}
