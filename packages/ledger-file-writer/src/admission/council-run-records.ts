/** Which council step records does the ledger admit, whichever schema stamp each row was written under? */
import { COUNCIL_RUN_RECORD_VERSION, CouncilRunRecordSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import type { LedgerAdmission } from "../declare-ledger-admission";

/** The stamps in the council record's change history; a repacked file keeps the stamp each of its rows was written under. */
export const COUNCIL_RUN_RECORD_WRITTEN_VERSIONS = [
  "2026-09-21T12:00", "2026-10-04", "2026-10-11", "2026-11-05", COUNCIL_RUN_RECORD_VERSION,
] as const;

// The current schema pins its own stamp, so an older row is judged by every current rule with its stamp read as current.
// Older rows carry no refused_ledger cell; the current schema defaults it to null.
const WrittenCouncilRunRecordSchema = z.strictObject({
  ...CouncilRunRecordSchema.shape,
  version: z.enum(COUNCIL_RUN_RECORD_WRITTEN_VERSIONS),
}).superRefine((row, ctx) => {
  const current = CouncilRunRecordSchema.safeParse({ ...row, version: COUNCIL_RUN_RECORD_VERSION });
  if (!current.success) {
    for (const issue of current.error.issues) ctx.addIssue({ code: "custom", message: issue.message, path: issue.path });
  }
});

export const councilRunRecordsAdmission: LedgerAdmission<z.infer<typeof WrittenCouncilRunRecordSchema>> = {
  contracts: [{ schema: WrittenCouncilRunRecordSchema, schemaVersion: COUNCIL_RUN_RECORD_VERSION }],
  keepRecordedVersion: true,
};
