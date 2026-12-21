/** Which item health rows does the ledger admit, including files that still hold retired cells? */
import { ITEM_HEALTH_ROW_VERSION, ItemHealthRowSchema } from "@idhazh/common-contracts/schemas/item-health-row";
import type { z } from "zod";
import type { LedgerAdmission } from "../declare-ledger-admission";

// The row's own preprocess discards these cells; naming them lets the reader accept the older files that hold them.
const DISCARDED_CELLS = ["runner_name", "cgroup_peak_bytes", "max_output_tokens"] as const;

export const itemHealthAdmission: LedgerAdmission<z.infer<typeof ItemHealthRowSchema>> = {
  contracts: [{ schema: ItemHealthRowSchema, schemaVersion: ITEM_HEALTH_ROW_VERSION }],
  migrate: { retired: DISCARDED_CELLS },
  keepRecordedVersion: true,
};
