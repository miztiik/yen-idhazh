/** Which visual attempt rows does the ledger admit, including files written before model_reason existed? */
import { VISUAL_ATTEMPT_ROW_VERSION, VisualAttemptRowSchema } from "@idhazh/common-contracts/schemas/visual-attempt-row";
import type { z } from "zod";
import type { LedgerAdmission } from "../declare-ledger-admission";

// Older files lack model_reason; the schema defaults it to null.
export const visualDesignAttemptsAdmission: LedgerAdmission<z.infer<typeof VisualAttemptRowSchema>> = {
  contracts: [{ schema: VisualAttemptRowSchema, schemaVersion: VISUAL_ATTEMPT_ROW_VERSION }],
  keepRecordedVersion: true,
};
