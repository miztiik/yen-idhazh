/** Which telemetry files did a narration run leave for the record job to land? */
import { PersistedLedgerFileSchema } from "@idhazh/ledger-file-writer";
import { z } from "zod";

export const NARRATION_RECEIPTS_VERSION = "2026-12-27";

export const NarrationReceiptsSchema = z.strictObject({
  version: z.literal(NARRATION_RECEIPTS_VERSION),
  // The UTC day every row of the run is filed under.
  date: z.iso.date(),
  files: z.array(PersistedLedgerFileSchema),
}).meta({
  version: NARRATION_RECEIPTS_VERSION,
  readCompatibility: "current_only; written and read within one workflow run",
  changelog: [{ version: NARRATION_RECEIPTS_VERSION, change: "Declare the telemetry files a narration run filed." }],
});
