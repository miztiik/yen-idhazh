/** Which admission reads a ledger whose whole history is one contract? */
import type { LedgerAdmission } from "./declare-ledger-admission";
import type { LedgerRowContract } from "./ledger-types";

/**
 * Every row keeps the `version` it was recorded under, so reading a file never rewrites a cell. The contract must refuse
 * a cell it does not declare, so a row can never lose one silently.
 */
export function admitCurrentContract<Row extends object>(contract: LedgerRowContract<Row>): LedgerAdmission<Row> {
  return { contracts: [contract], keepRecordedVersion: true };
}
