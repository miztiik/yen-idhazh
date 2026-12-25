/** Which telemetry files has one topic run filed so far, for a later job to land? */
import { z } from "zod";
import { PersistedLedgerFileSchema } from "@idhazh/ledger-file-writer";

export const TELEMETRY_RECEIPTS_VERSION = "2026-12-25" as const;

export const TelemetryReceiptsSchema = z.strictObject({
  version: z.literal(TELEMETRY_RECEIPTS_VERSION),
  /** The UTC day every row of the run is filed under: the day its first stage started. */
  date: z.iso.date(),
  host_unit_id: z.string().nullable(),
  files: z.array(PersistedLedgerFileSchema),
}).meta({
  version: TELEMETRY_RECEIPTS_VERSION,
  readCompatibility: "current_only; written and read within one workflow run",
  changelog: [{ version: TELEMETRY_RECEIPTS_VERSION, change: "Declare the telemetry files one topic run filed." }],
});
export type TelemetryReceipts = z.infer<typeof TelemetryReceiptsSchema>;
