/** Which row does one pass of the squash leave in the Gardener's record, and is it filed where a record belongs? */
import { COLLECTION_PRUNE_ROW_VERSION, CollectionPruneRowSchema } from "@idhazh/common-contracts";
import type { HistoryPolicy } from "@idhazh/common-contracts";
import { checkRecordFiled } from "./check-shard-ownership";
import { declareGardenerRecord, GARDENER_LEDGER } from "./declare-gardener-record";
import type { ShardIdentity } from "./declare-shard-run";
import { formatUtcInstant } from "./format-utc-instant";
import { SQUASH_TASK_NAME } from "./get-main-history-squash-due";
import { readLedgerCatalog } from "./read-ledger-catalog";
import { readLedgerDoor } from "./read-ledger-door";
import { formatUtcDay, readUtcDay, startOfDayBefore } from "./read-utc-day";
import { recordGardenerShard } from "./record-gardener-shard";

export type SquashPass = Readonly<{
  // The commits main held before the pass, and how many of them the new root replaced.
  seen: number;
  collapsed: number;
  // The UTC day the cut falls on: a commit authored by its first instant is old.
  cutDay: string;
  durationMs: number;
  endedAtMs: number;
}>;

export type SquashRowPlace = Readonly<{
  // The checkout the row is filed in, and the config folder that places the Gardener ledger.
  repoRoot: string;
  configRoot: string;
  identity: ShardIdentity;
}>;

/**
 * File one row for a pass, as a shard files a row for each task, and return the file that holds it: one path, or
 * none when the Gardener family takes no new rows. A file anywhere but the record's own place is thrown.
 */
export async function recordSquashRow(place: SquashRowPlace, policy: HistoryPolicy, pass: SquashPass): Promise<readonly string[]> {
  const { repoRoot, configRoot, identity } = place;
  const cut = readUtcDay(pass.cutDay);
  if (cut === null) throw new RangeError("the cut is not a UTC day, YYYY-MM-DD");
  // The newest day whose commits are all old: the cut falls on the first instant of the day after it.
  const handled = formatUtcDay(startOfDayBefore(cut, 1));
  const row = CollectionPruneRowSchema.parse({
    version: COLLECTION_PRUNE_ROW_VERSION,
    date: identity.today,
    task: SQUASH_TASK_NAME,
    run_id: identity.run_id,
    attempt: identity.attempt,
    job: "history",
    shard: identity.shard,
    since: null,
    until: handled,
    max_deletes_per_run: policy.max_deletes_per_run,
    dry_run: false,
    candidates_seen: pass.seen,
    selected: pass.collapsed,
    deleted: pass.collapsed,
    bytes_freed: 0,
    stopped_because: "exhausted",
    handled_through: handled,
    duration_ms: Math.round(pass.durationMs),
    work_ended_at: formatUtcInstant(pass.endedAtMs),
  });
  const door = await readLedgerDoor(configRoot, GARDENER_LEDGER);
  const files = await recordGardenerShard({ repoRoot, door, identity, job: "history", rows: [row] });
  if (files.length === 0) return [];
  const filing = checkRecordFiled(files, declareGardenerRecord(await readLedgerCatalog(configRoot)).folders, identity.today);
  if (filing.check !== null) throw new Error(`the squash row was not filed in the Gardener's record: ${filing.check.id}`);
  return [filing.path];
}
