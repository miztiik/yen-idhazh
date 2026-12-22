/** Does a period's own file sit at its path though no index names it, and what entry does its footer earn it? */
import { join } from "node:path";
import {
  StoredLedgerFileRefused, countParquetRows, inspectStoredLedgerFile, newestStampOf,
} from "@idhazh/ledger-file-writer";
import type { DoorLedgerDeclaration, InspectedLedgerFile, StoredLedgerFileRefusal } from "@idhazh/ledger-file-writer";
import type { PeriodEntry } from "./declare-period-entries";
import { ManualActionError } from "./declare-task-errors";
import type { FileListing } from "./list-task-files";
import { STATE_DIRNAME } from "./name-ledger-folders";
import type { LedgerFolders, LedgerPeriod } from "./name-ledger-folders";
import type { LedgerDoor } from "./read-ledger-door";
import { compactFile } from "./read-named-trees";

export type AdoptedFile = Readonly<{ path: string; entry: PeriodEntry }>;

// The refusals that say the file in this period's place is another ledger's, period's or writer's, so only a person can
// say whose it is. Any other file this build cannot read is a defect.
const FOREIGN: ReadonlySet<StoredLedgerFileRefusal> = new Set(["envelope-mismatch", "location-mismatch"]);

/** A file that sits where a period's goes and cannot be adopted refuses the period; anything else is a defect. */
export function isAdoptionRefusal(error: unknown): error is Error {
  return error instanceof StoredLedgerFileRefused || error instanceof ManualActionError;
}

/**
 * The file is fetched with the files beside it, inside what is left of the shard's download budget, then judged from
 * its footer alone, so no row is decoded. Null when no file sits at the period's path.
 */
export async function adoptPackedFile(input: {
  repoRoot: string;
  listing: FileListing;
  folders: LedgerFolders;
  door: LedgerDoor;
  declaration: DoorLedgerDeclaration<object>;
  period: LedgerPeriod;
  covers: string;
}): Promise<AdoptedFile | null> {
  const { repoRoot, listing, folders, door, declaration, period, covers } = input;
  const path = compactFile(listing, folders, period, covers);
  if (path === null) return null;
  await listing.fetchWithinBudget([], { beside: [path] });
  let held: InspectedLedgerFile;
  try {
    held = await inspectStoredLedgerFile({
      root: join(repoRoot, STATE_DIRNAME), path: path.slice(STATE_DIRNAME.length + 1),
      registration: door.registryEntry, maxSchemaVersion: newestStampOf(declaration.admission),
    });
  } catch (error) {
    if (!(error instanceof StoredLedgerFileRefused) || !FOREIGN.has(error.reason)) throw error;
    throw new ManualActionError(
      `${path} sits where the ${declaration.ledger} ${period} file for ${covers} goes, and its footer says it is not that file (${error.reason}), so it is not adopted`,
    );
  }
  return {
    path,
    entry: {
      covers, rows: await countParquetRows(held.bytes), bytes: listing.sizeOf(path), file_sha256: held.fileSha256,
      state: "packed", lost_days: [], set_aside: 0,
    },
  };
}
