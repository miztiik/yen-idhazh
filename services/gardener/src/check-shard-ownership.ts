/** Did a shard write only where it may: each task inside the folders it owns, each report a fresh file of the wake's day, and the record the one file no task owns? */
import { RelPathSchema } from "@idhazh/common-contracts";
import type { TaskKind } from "@idhazh/common-contracts";
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import type { PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import { checkWrittenPathsAreOwned } from "./check-written-paths-are-owned";
import type { ShardCheck, ShardRunCheckId } from "./declare-shard-run";
import type { Pass } from "./declare-task-pass";
import { STATE_DIRNAME, foldersOf, rawRootOf } from "./name-ledger-folders";
import type { LedgerFolders } from "./name-ledger-folders";
import { isUtcDay } from "./name-utc-periods";

// A report a task files through the ledger door sits in the raw day folder of a ledger its declaration appends to:
// `<raw root>/<YYYY>/<MM>/<DD>/<file id>.<container>`, the file id a UUID in lower case. Anything else is not one,
// and a file name is compared as text, so no other spelling of the same id can pass.
const REPORT_FILE = /^(\d{4})\/(\d{2})\/(\d{2})\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(?:parquet|json)$/;

// A check names a path only when it is spelt in the closed grammar of a repository path, so that no word of a
// file reaches a line or a summary (Guardrail 11); a path outside the grammar is refused without being quoted.
function refusal(id: ShardRunCheckId, task: string | null, path: string | null): ShardCheck {
  return { id, task, path: path !== null && RelPathSchema.safeParse(path).success ? path : null };
}

// A clean repository path is held by the folder that is itself, so the one rule that says what a clean path is stays one rule.
const isCleanPath = (path: string): boolean => checkWrittenPathsAreOwned([path], [path]);

// A raw file of a ledger the declaration appends to, under any day or under the wake's day alone. Only a ledger
// the door writes in two tiers has raw day folders, so any other name holds no report.
function isReportFile(path: string, ledgers: readonly string[], catalog: LedgerCatalog, today: string | null): boolean {
  return ledgers.some(name => {
    const entry = catalog.get(name);
    if (entry === undefined || entry.grain !== "raw-and-compact") return false;
    const root = `${rawRootOf(foldersOf(entry))}/`;
    const found = path.startsWith(root) ? REPORT_FILE.exec(path.slice(root.length)) : null;
    if (found === null) return false;
    const day = `${found[1]}-${found[2]}-${found[3]}`;
    return isUtcDay(day) && (today === null || day === today);
  });
}

export type TaskWrites = Readonly<{
  task: string;
  kind: TaskKind;
  pass: Pass;
  // The folders the task's declaration owns, each held to the ledgers it is bound to own (`ownedPrefixes`).
  owned: readonly string[];
  // The ledgers the task's declaration files reports into without owning their folders.
  appendsTo: readonly string[];
  catalog: LedgerCatalog;
  // The UTC day of the wake.
  today: string;
}>;

/**
 * The first reason a task's pass reached outside what it owns, or null. Every path it took and every file it
 * wrote is checked, on a dry run too, because the check is over the selection and not over what was deleted. A
 * collection task is checked on what it wrote alone: what it takes lives on GitHub, not in this repository. A raw
 * file a task files through the ledger door into a ledger it appends to is held to that ledger instead, and every
 * report it hands back as `appended` has to be a fresh file of that ledger under the wake's day, which is how the
 * shard's own record is held too: one new file the ledger door named, which can overwrite nothing.
 */
export function checkTaskWrites(input: TaskWrites): ShardCheck | null {
  const { task, kind, pass, owned, appendsTo, catalog, today } = input;
  const touched = [...(kind === "collection" ? [] : pass.taken), ...pass.written];
  for (const path of touched) {
    if (!isCleanPath(path)) return refusal("path-malformed", task, path);
    if (!checkWrittenPathsAreOwned([path], owned) && !isReportFile(path, appendsTo, catalog, null)) {
      return refusal("path-not-owned", task, path);
    }
  }
  for (const path of pass.appended) {
    if (!isReportFile(path, appendsTo, catalog, today)) return refusal("append-outside-day", task, path);
  }
  return null;
}

export type RecordFiling = Readonly<{ check: null; path: string }> | Readonly<{ check: ShardCheck; path: null }>;

/**
 * Whether exactly one file was filed for the shard's record, at the place recomputed from the Gardener ledger's
 * folders, the wake's day and the file's own id. Anything other than one file means the family the Gardener
 * writes into takes no new rows, and a record into a family that takes none is not a record. The record is the
 * one write no task owns, so its place is held to the ledger and never to a declaration.
 */
export function checkRecordFiled(files: readonly PersistedLedgerFile[], folders: LedgerFolders, today: string): RecordFiling {
  const [file, ...more] = files;
  if (file === undefined || more.length > 0) return { check: refusal("record-not-filed", null, null), path: null };
  const path = `${STATE_DIRNAME}/${file.path}`;
  const expected = `${rawRootOf(folders)}/${today.slice(0, 4)}/${today.slice(5, 7)}/${today.slice(8, 10)}/${file.file_id}.parquet`;
  if (path !== expected) return { check: refusal("record-misplaced", null, path), path: null };
  return { check: null, path };
}
