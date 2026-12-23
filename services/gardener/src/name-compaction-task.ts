/** Which declaration name compacts one ledger, in production or under the trial roots? */
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import type { LedgerName } from "./declare-task-function";
import { registeredEntry } from "./read-ledger-catalog";

/** `compact-` or `compact-trial-` and the ledger's registry folder, each `/` written `-`, so no two ledgers share a name. */
export function compactionTaskName(ledger: LedgerName, catalog: LedgerCatalog, trial = false): string {
  const folder = registeredEntry(catalog, ledger).prefix.replaceAll("/", "-");
  return trial ? `compact-trial-${folder}` : `compact-${folder}`;
}
