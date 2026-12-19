/** Validate completed machine receipts reported by one native Work command. */
import { z } from "zod";
import {
  DateStampSchema, ReadTaskPerformanceRowSchema, RelPathSchema, Sha256Schema, WriterIdentitySchema,
} from "@idhazh/common-contracts";
import { PersistedLedgerFileSchema } from "@idhazh/ledger-file-writer";
import { StartTaskProfileResponseSchema, StopTaskProfileResponseSchema } from "@idhazh/host-probes/profile-commands";

export const DigestPerformanceCompletedFileSchema = z.strictObject({
  source_path: RelPathSchema,
  target_path: RelPathSchema,
  receipt: PersistedLedgerFileSchema,
  file_sha256: Sha256Schema,
  writer: WriterIdentitySchema,
  date: DateStampSchema,
  shard: z.int().nonnegative(),
  row_count: z.int().nonnegative(),
}).superRefine((file, context) => {
  if (file.source_path !== file.receipt.path || file.target_path !== `state/${file.source_path}`
    || file.date !== file.receipt.covers || file.row_count !== file.receipt.row_count
    || file.shard !== file.writer.shard) {
    context.addIssue({ code: "custom", message: "Completed machine file differs from its receipt or writer" });
  }
});

export const DigestWorkObservationSchema = z.strictObject({
  profile_status: z.enum(["started", "disabled", "unavailable", "reused"]),
  row: ReadTaskPerformanceRowSchema,
  profile_evidence: z.strictObject({
    opened: StartTaskProfileResponseSchema,
    closed: StopTaskProfileResponseSchema,
  }).nullable(),
  issue_count: z.int().nonnegative(),
});

export const DigestPerformanceCompletedEventSchema = z.strictObject({
  event: z.literal("digest_performance_completed"),
  source_root: z.literal("performance"),
  completed_files: z.array(DigestPerformanceCompletedFileSchema),
  work_observation: DigestWorkObservationSchema.nullable(),
});
