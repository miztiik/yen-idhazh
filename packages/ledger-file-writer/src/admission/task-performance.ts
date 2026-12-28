/** Which task performance rows does the ledger admit, whichever layout and schema stamp each was written under? */
import {
  ReadTaskPerformanceRowSchema, TASK_PERFORMANCE_VERSION, TaskPerformanceRawContracts,
} from "@idhazh/common-contracts";
import type { z } from "zod";
import type { LedgerAdmission } from "../declare-ledger-admission";
import { appendIdentityColumns, describeObjectSchema } from "../row-schema";
import { storedColumnsMatch } from "../stored-column-layout";

// Serving readings were stored under these names until the native series names replaced them; the read schema renames them.
const EARLIER_SERVING_COLUMNS = [
  "server_prompt_seconds", "server_prompt_tokens", "server_generation_tokens",
  "server_generation_seconds", "server_context_peak_tokens",
] as const;

export const taskPerformanceAdmission: LedgerAdmission<z.infer<typeof ReadTaskPerformanceRowSchema>> = {
  contracts: [{ schema: ReadTaskPerformanceRowSchema, schemaVersion: TASK_PERFORMANCE_VERSION }],
  migrate: { retired: EARLIER_SERVING_COLUMNS },
  keepRecordedVersion: true,
  fileColumnsComplete(columns, file) {
    if (file.tier === "compact") return true;
    const layouts = TaskPerformanceRawContracts
      .filter(contract => contract.schemaVersion === file.schemaVersion)
      .map(contract => appendIdentityColumns(
        describeObjectSchema(contract.schema).fields, file.envelopeVersion,
      ));
    return layouts.length !== 0 && storedColumnsMatch(columns, layouts);
  },
};
