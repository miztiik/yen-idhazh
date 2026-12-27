/** Which closed words and value spellings do the Gardener's event payloads share? */
import { z } from "zod";
import { DateStampSchema, MonthStampSchema, YearStampSchema } from "./primitives";

export const GARDENER_EVENT_VERSION = "2026-12-27" as const;
// The owner process and the route that write and read these events are one commit of one run.
export const GARDENER_EVENT_CONTRACT = {
  version: GARDENER_EVENT_VERSION,
  readCompatibility: "current_only; the process that writes these events and the one that reads them are one run at one commit",
  changelog: [
    {
      version: GARDENER_EVENT_VERSION,
      change: "Add the leftover-workflow-runs collection to TaskFinished.",
      why: "The finished task says its taken members are workflow run ids.",
    },
    {
      version: "2026-12-23",
      change: "Add the shard-over-download-budget event, and writer_failure to TaskFinished.",
      why: "An over-budget shard or a failed ledger write names its cause in the log.",
    },
    {
      version: "2026-12-22",
      change: "Add reason to PeriodRefused, and stale_count to the shard's last event with at most 20 stale paths named.",
      why: "A refused period or a stale landing can be diagnosed from the log alone.",
    },
    {
      version: "2026-12-21",
      change: "Declare the native Gardener task events.",
      why: "The job log shows what each task did as events a reader can parse.",
    },
  ],
} as const;

// How one shard's commit came to rest on main, decided from facts read from git and never from a push's text.
export const ShardLandingSchema = z.enum(["landed", "already-on-main", "stale", "lost", "refused"]);
export type ShardLanding = z.infer<typeof ShardLandingSchema>;

export const ShardStopSchema = z.enum(["listing-failed", "check-refused", "crashed"]);
export type ShardStop = z.infer<typeof ShardStopSchema>;

// Listed in the order the run report reads them: the first word that holds is the outcome.
export const TaskOutcomeSchema = z.enum([
  "failed", "deferred", "dry-run", "ceiling", "done", "empty", "not-due", "outside-range",
]);
export type TaskOutcome = z.infer<typeof TaskOutcomeSchema>;

export const CompactionStepSchema = z.enum([
  "expire-years", "drop-months", "pack-years", "close-months", "reopen-months", "pack-days",
]);
export type CompactionStep = z.infer<typeof CompactionStepSchema>;

export const StartReasonSchema = z.enum([
  "mark", "oldest-indexed", "oldest-raw-day", "keep-line", "operator-range", "none",
]);
export type StartReason = z.infer<typeof StartReasonSchema>;

// The query door's four ways a packed ledger can lack a file; the frontend carries its own copy of the list.
export const LedgerFaultSchema = z.enum(["not-packed", "index-missing", "file-missing", "day-missing"]);
export type LedgerFault = z.infer<typeof LedgerFaultSchema>;

// The packing maintainer's words for why it would not pack one period. `PERIOD_REFUSALS` in the ledger file writer
// owns the list and this is the copy an event may carry, so a refusal says a closed word and never a file's text.
export const PeriodRefusalReasonSchema = z.enum([
  "missing-local-member", "changed-member", "malformed-member", "unsupported-member", "unreadable-member",
  "overlapping-members", "target-conflict", "settle-refused", "unpackable-rows", "file-too-large", "write-too-large",
  "write-refused", "read-back",
]);
export type PeriodRefusalReason = z.infer<typeof PeriodRefusalReasonSchema>;

// Where the packing maintainer failed without refusing, and why: copies of the ledger file writer's
// `MAINTENANCE_STAGES` and `MAINTENANCE_FAILURE_CODES`.
export const MaintenanceStageSchema = z.enum([
  "name-sources", "inspect-sources", "read-sources", "settle-rows", "write-compact", "verify-output",
  "verify-sources-after-write",
]);
export const MaintenanceFailureCodeSchema = z.enum(["permission-denied", "no-space", "io-error", "unexpected-error"]);

// The gardener logs nothing below info.
export const GardenerSeveritySchema = z.enum(["info", "warning", "error"]);
export type GardenerSeverity = z.infer<typeof GardenerSeveritySchema>;

// A UTC day, month or year.
export const PeriodStampSchema = z.union([DateStampSchema, MonthStampSchema, YearStampSchema]);

// An exception's type name, such as `ValueError`: code, never what it said.
export const ErrorTypeSchema = z.string().max(128).regex(/^[A-Za-z_][A-Za-z0-9_]*$/);

// Where an exception was raised, as a Python `module:line` or a TypeScript `relative/path.ts:line`.
// Neither spelling can hold a space or a second colon, so no message text fits in one (Guardrail 11).
const PYTHON_PLACE = "[A-Za-z_][A-Za-z0-9_.]*:[0-9]+";
const TYPESCRIPT_PLACE = "[A-Za-z0-9_][A-Za-z0-9_.-]*(?:/[A-Za-z0-9_][A-Za-z0-9_.-]*)*\\.ts:[0-9]+";
export const CodePlaceSchema = z.string().max(256).regex(new RegExp(`^(?:${PYTHON_PLACE}|${TYPESCRIPT_PLACE})$`));
