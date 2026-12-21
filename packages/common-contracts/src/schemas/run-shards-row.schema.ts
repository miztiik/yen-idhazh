/** Which fields does one stored run-shards ledger row hold? */
import { z } from "zod";
import { FileEnvelopeSchema } from "./envelope.schema";
import { DateStampSchema, PositiveCountSchema, RunIdSchema } from "./primitives";

export const RUN_SHARDS_ROW_VERSION = "2026-10-11" as const;

const RunShardsRowSchema = z.strictObject({
  version: z.literal(RUN_SHARDS_ROW_VERSION),
  date: DateStampSchema,
  run_id: RunIdSchema,
  shards: PositiveCountSchema.nullable(),
  written_at_ms: FileEnvelopeSchema.shape.written_at_ms,
  file_id: FileEnvelopeSchema.shape.file_id,
});
export type RunShardsRow = z.infer<typeof RunShardsRowSchema>;
export const runShardsContract = { schema: RunShardsRowSchema, schemaVersion: RUN_SHARDS_ROW_VERSION };
