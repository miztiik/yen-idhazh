/** What does a reader of the Gardener's own record need to know of it: its ledger, where its files sit, and the one contract its rows are read by? */
import { CollectionPruneRowContract } from "@idhazh/common-contracts";
import type { CollectionPruneRow } from "@idhazh/common-contracts";
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import type { LedgerAdmission, LedgerRegistration } from "@idhazh/ledger-file-writer";
import { TaskInputError } from "./declare-task-errors";
import { foldersOf } from "./name-ledger-folders";
import type { LedgerFolders } from "./name-ledger-folders";

// The ledger the Gardener files its record in, one row for each task of each wake. A name in the ledger registry,
// the same word the ledger writer files these rows under, not a knob.
export const GARDENER_LEDGER = "gardener";

/**
 * Every row keeps the `version` it was recorded under, so reading a file never rewrites a cell, and the contract
 * refuses a cell it does not declare, so a row can never lose one silently.
 */
export const gardenerRecordAdmission: LedgerAdmission<CollectionPruneRow> = {
  contracts: [CollectionPruneRowContract],
  keepRecordedVersion: true,
};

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
