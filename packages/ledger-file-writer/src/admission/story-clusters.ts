/** Which story cluster observations does the ledger admit, under the two row schema stamps it was read under? */
import { STORY_CLUSTERS_READ_VERSIONS, StoryClustersRowReadContracts } from "@idhazh/common-contracts";
import type { StoryClustersRow } from "@idhazh/common-contracts";
import type { LedgerAdmission } from "../declare-ledger-admission";

const READ_VERSIONS: readonly string[] = STORY_CLUSTERS_READ_VERSIONS;

// Both stamps are one schema: its version enum and refinements admit the earlier 25-column layout.
export const storyClustersAdmission: LedgerAdmission<StoryClustersRow> = {
  contracts: StoryClustersRowReadContracts,
  keepRecordedVersion: true,
  // The schema defaults an absent active.version, but a stored cell without one is refused.
  cellsComplete: ({ active }) => typeof active !== "object" || active === null || Object.hasOwn(active, "version"),
  rowBelongs: (row, identity, envelope) => row.date === identity.covers
    && (envelope.tier !== "raw" || row.assembly_git_sha === envelope.identity.git_sha),
  fileBelongs: (envelope, rowCount) => READ_VERSIONS.includes(envelope.row_schema_version)
    && rowCount > 0 && (envelope.tier !== "raw" || rowCount === 1),
};
