/** What did one Live telemetry snapshot run pack, skip or fail to settle? */
import { z } from "zod";
import {
  CommitShaSchema, CountSchema, SchemaVersionSchema, TimestampSchema, reject,
} from "./primitives";
import { validRecordedInstant } from "../observation-order";
import { AccountingDaySchema } from "./recorded-instant.schema";

// backend/idhazh/contracts/live_telemetry_run.py owns this row; this is its hand copy, held in step by test_ledger_column_parity.py.
export const LIVE_TELEMETRY_RUN_ROW_VERSION = "2026-11-29" as const;
const LiveTelemetryTriggerSchema = z.enum([
  "workflow_run", "schedule", "workflow_dispatch", "local", "other",
]);
const LiveTelemetryRunStatusSchema = z.enum([
  "pushed", "partial_failure", "unchanged", "failed", "cancelled",
]);

export const LiveTelemetryRunRowSchema = z.strictObject({
  version: SchemaVersionSchema.default(LIVE_TELEMETRY_RUN_ROW_VERSION),
  date: AccountingDaySchema,
  workflow_run_id: CountSchema,
  workflow_run_attempt: z.int().min(1),
  trigger_event: LiveTelemetryTriggerSchema,
  source_git_sha: CommitShaSchema,
  recorded_at_utc: TimestampSchema.refine(validRecordedInstant, "must be a valid UTC instant"),
  duration_ms: CountSchema,
  status: LiveTelemetryRunStatusSchema,
  consented_ledger_count: CountSchema,
  ledgers_packed: CountSchema,
  ledgers_changed: CountSchema,
  files_packed: CountSchema,
  rows_packed: CountSchema,
  bytes_packed: CountSchema,
  set_aside_count: CountSchema,
  failed_ledger_count: CountSchema,
}).superRefine((row, ctx) => {
  if (row.ledgers_packed > row.consented_ledger_count) {
    reject(ctx, "ledgers_packed cannot exceed consented_ledger_count");
  }
  if (row.ledgers_changed > row.ledgers_packed) {
    reject(ctx, "ledgers_changed cannot exceed ledgers_packed");
  }
  const hasPartialFault = row.set_aside_count > 0 || row.failed_ledger_count > 0;
  if (row.status === "partial_failure" && !hasPartialFault) {
    reject(ctx, "partial_failure status requires set_aside_count > 0 or failed_ledger_count > 0");
  }
  if (row.status === "pushed" && hasPartialFault) {
    reject(ctx, "pushed status cannot carry set_aside_count or failed_ledger_count; use partial_failure");
  }
  if (row.status === "unchanged" && row.ledgers_changed !== 0) {
    reject(ctx, "unchanged status requires ledgers_changed to be 0");
  }
}).meta({
  version: LIVE_TELEMETRY_RUN_ROW_VERSION,
  changelog: [
    {
      version: LIVE_TELEMETRY_RUN_ROW_VERSION,
      change: "Initial shape: live telemetry run status, ledger counts, and partial faults.",
      why: "Operations tracks live-snapshot cadence, ledgers packed, skips, and faults.",
    },
  ],
});
export type LiveTelemetryRunRow = z.infer<typeof LiveTelemetryRunRowSchema>;
export const LiveTelemetryRunRowContract = {
  schemaVersion: LIVE_TELEMETRY_RUN_ROW_VERSION, schema: LiveTelemetryRunRowSchema,
} as const;
