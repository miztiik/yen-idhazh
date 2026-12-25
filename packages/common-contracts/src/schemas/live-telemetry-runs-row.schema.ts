/** What did one Live telemetry snapshot run pack, skip or fail to settle? */
import { z } from "zod";
import {
  CommitShaSchema, CountSchema, SchemaVersionSchema, TimestampSchema, reject,
} from "./primitives";
import { validRecordedInstant } from "../observation-order";
import { AccountingDaySchema } from "./recorded-instant.schema";

export const LIVE_TELEMETRY_RUN_ROW_VERSION = "2026-11-29" as const;
const LiveTelemetryTriggerSchema = z.enum([
  "workflow_run", "schedule", "workflow_dispatch", "local", "other",
]);
const LiveTelemetryRunStatusSchema = z.enum([
  "pushed", "partial_failure", "unchanged", "failed", "cancelled",
]);

export const LiveTelemetryRunRowSchema = z.strictObject({
  version: SchemaVersionSchema.default(LIVE_TELEMETRY_RUN_ROW_VERSION),
  date: AccountingDaySchema.describe("UTC day the run executed."),
  workflow_run_id: CountSchema.describe("GitHub Actions workflow run identifier; 0 for a local run."),
  workflow_run_attempt: z.int().min(1).describe("GitHub Actions run attempt number."),
  trigger_event: LiveTelemetryTriggerSchema.describe("Event that started the run."),
  source_git_sha: CommitShaSchema.describe("Default-branch commit whose data the run read."),
  recorded_at_utc: TimestampSchema.refine(validRecordedInstant, "must be a valid UTC instant")
    .describe("UTC instant the run finished."),
  duration_ms: CountSchema.describe("Snapshot run wall clock in milliseconds."),
  status: LiveTelemetryRunStatusSchema.describe("How the run ended."),
  consented_ledger_count: CountSchema.describe("Consented raw-and-compact ledgers inspected, not counting this one."),
  ledgers_packed: CountSchema.describe("Ledgers with at least one settled live day in the built snapshot."),
  ledgers_changed: CountSchema.describe("Ledgers whose snapshot changed from the previous live branch tip."),
  files_packed: CountSchema.describe("Settled daily Parquet files in the snapshot."),
  rows_packed: CountSchema.describe("Settled rows across the snapshot files."),
  bytes_packed: CountSchema.describe("Bytes across the snapshot files."),
  set_aside_count: CountSchema.describe("Unreadable raw files skipped across the inspected ledgers."),
  failed_ledger_count: CountSchema.describe("Ledgers whose settlement failed."),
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
