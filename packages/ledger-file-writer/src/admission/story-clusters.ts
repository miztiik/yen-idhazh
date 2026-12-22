/** Which story cluster observations does the ledger admit, under the two row schema stamps it was read under? */
import { StoryClustersRowReadContracts } from "@idhazh/common-contracts";
import type { StoryClustersRow } from "@idhazh/common-contracts";
import type { LedgerAdmission } from "../declare-ledger-admission";

// Both stamps are one schema: its version enum and refinements admit the earlier 25-column layout.
export const storyClustersAdmission: LedgerAdmission<StoryClustersRow> = {
  contracts: StoryClustersRowReadContracts,
  keepRecordedVersion: true,
};
