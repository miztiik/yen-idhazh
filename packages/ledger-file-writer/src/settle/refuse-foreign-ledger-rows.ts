/** Does every row of a settlement belong to the ledger the settlement was declared for? */
import type { RowIdentity } from "@idhazh/common-contracts";
import { SettleRefused } from "./settle-refused";
import type { StoredFiles } from "./settled-rows";

/** Python refused a foreign row only in the four special modes; a declared strategy refuses it in every mode. */
export function refuseForeignLedgerRows(ledger: RowIdentity["ledger"], files: StoredFiles<object>): void {
  for (const rows of files) {
    for (const { identity } of rows) {
      if (identity.ledger !== ledger) throw new SettleRefused("foreign-ledger-row", ledger, [`row of ${identity.ledger}`]);
    }
  }
}
