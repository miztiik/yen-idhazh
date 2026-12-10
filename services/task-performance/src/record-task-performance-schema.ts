/** What can a caller send and receive on the Task Performance HTTP command? */
import { z } from "zod";
import {
  AccountingDaySchema, CommitShaSchema, PositiveCountSchema, StoredTaskPerformanceRowSchema,
  TaskPerformanceIdentitySchema, TaskPerformanceMeasurementSchema,
} from "@idhazh/common-contracts";
import { PersistedLedgerFileSchema } from "@idhazh/ledger-file-writer";

export const RecordTaskPerformanceRequestSchema = z.strictObject({
  date: AccountingDaySchema,
  writer: TaskPerformanceIdentitySchema.extend({ attempt: PositiveCountSchema, git_sha: CommitShaSchema }),
  measurement: TaskPerformanceMeasurementSchema,
});

export const RecordTaskPerformanceResponseSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("written"), row: StoredTaskPerformanceRowSchema, files: z.tuple([PersistedLedgerFileSchema]),
  }),
  z.strictObject({ status: z.literal("skipped"), reason: z.literal("ledger_not_active"), row: z.null(), files: z.tuple([]) }),
]);
