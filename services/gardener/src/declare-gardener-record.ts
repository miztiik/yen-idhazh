/** What does a reader of the Gardener's own record need to know of it: its ledger, where its files sit, and the registration the ledger reader holds them to? */
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { LEDGER_DECLARATIONS } from "@idhazh/ledger-file-writer";
import type { LedgerRegistration } from "@idhazh/ledger-file-writer";
import { TaskInputError } from "./declare-task-errors";
import { foldersOf } from "./name-ledger-folders";
import type { LedgerFolders } from "./name-ledger-folders";

// The ledger the Gardener files its record in, one row for each task of each wake, under the name the ledger
// writer's own declarations give it. That declaration also says which contract reads its rows, which cells make
// two rows one record and which of them stays, so none of that is said again here.
export const GARDENER_LEDGER = LEDGER_DECLARATIONS.gardener.ledger;

/** Where the record's files sit, and the registration the ledger reader holds them to. */
export type GardenerRecord = Readonly<{ folders: LedgerFolders; registration: LedgerRegistration }>;

/** The record as the ledger registry names it, or a refusal when the registry holds no such raw-and-compact ledger. */
export function declareGardenerRecord(catalog: LedgerCatalog): GardenerRecord {
  const entry = catalog.require(GARDENER_LEDGER);
  const family = catalog.families.find(held => held.ledgers.some(ledger => ledger.name === entry.name));
  if (entry.grain !== "raw-and-compact" || family === undefined) {
    throw new TaskInputError(`the ledger registry does not file ${GARDENER_LEDGER} as a raw-and-compact ledger of a family`);
  }
  const folders = foldersOf(entry);
  return {
    folders,
    registration: { name: entry.name, family: family.name, grain: entry.grain, lifecycle_status: family.lifecycle_status, prefix: folders.prefix },
  };
}
