/** Which evaluation rows does the ledger admit, including files that still hold retired heuristic cells? */
import { DroppedCells, EVAL_ROW_VERSION, EvalRowSchema, RenamedCells } from "@idhazh/common-contracts/schemas/eval-row";
import type { z } from "zod";
import type { LedgerAdmission } from "../declare-ledger-admission";

export const summaryQualityEvalsAdmission: LedgerAdmission<z.infer<typeof EvalRowSchema>> = {
  contracts: [{ schema: EvalRowSchema, schemaVersion: EVAL_ROW_VERSION }],
  // The row's own preprocess discards the dropped cells and renames the others under their current names.
  migrate: { retired: [...DroppedCells, ...Object.keys(RenamedCells)] },
  keepRecordedVersion: true,
};
