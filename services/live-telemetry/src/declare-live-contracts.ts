/** What may a caller ask the live telemetry API, and what may it answer? */
import { z } from "zod";
import {
  CommitShaSchema, CountSchema, DateStampSchema, LiveTelemetryRunRowSchema, PositiveCountSchema, RelPathSchema,
} from "@idhazh/common-contracts";

export const LIVE_CONTRACT_VERSION = "2026-12-23" as const;

const meta = (change: string) => ({
  version: LIVE_CONTRACT_VERSION,
  readCompatibility: "current_only; the workflow caller and the API change together",
  changelog: [{ version: LIVE_CONTRACT_VERSION, change }],
});

// Keys and commit IDs are written to the runner's step outputs, so none may span lines.
const DeliveryKeySchema = z.string().regex(/^live-telemetry-[0-9a-f]{64}$/);

export const NameLiveDeliveryRequestSchema = z.strictObject({
  version: z.literal(LIVE_CONTRACT_VERSION),
  today: DateStampSchema.nullable().default(null),
}).meta(meta("Declare the delivery key API."));
export type NameLiveDeliveryRequest = z.input<typeof NameLiveDeliveryRequestSchema>;

export const NameLiveDeliveryResultSchema = z.strictObject({
  version: z.literal(LIVE_CONTRACT_VERSION),
  // Null when no confirmed snapshot can stand in for a new build.
  key: DeliveryKeySchema.nullable(),
}).meta(meta("Declare the delivery key API."));
export type NameLiveDeliveryResult = z.infer<typeof NameLiveDeliveryResultSchema>;

/** What one snapshot publication packed and pushed; the run record is built from it. */
export const LiveSnapshotReportSchema = z.strictObject({
  status: z.enum(["pushed", "unchanged", "dry-run"]),
  branch: z.string().min(1),
  today: DateStampSchema,
  max_tail_days: PositiveCountSchema,
  ledger_count: CountSchema,
  file_count: CountSchema,
  previous_tip: CommitShaSchema.nullable(),
  commit_sha: CommitShaSchema.nullable(),
  tree_sha: CommitShaSchema.nullable(),
  duration_ms: CountSchema,
  consented_ledger_count: CountSchema,
  ledgers_packed: CountSchema,
  ledgers_changed: CountSchema,
  files_packed: CountSchema,
  rows_packed: CountSchema,
  bytes_packed: CountSchema,
  set_aside_count: CountSchema,
  failed_ledger_count: CountSchema,
});
export type LiveSnapshotReport = z.infer<typeof LiveSnapshotReportSchema>;

export const PublishLiveSnapshotRequestSchema = z.strictObject({
  version: z.literal(LIVE_CONTRACT_VERSION),
  today: DateStampSchema.nullable().default(null),
  dry_run: z.boolean().default(false),
  // This run's record, packed even though the checkout's commit does not hold it.
  record_file: RelPathSchema.refine(path => path.startsWith("state/raw/live-telemetry-runs/"), "must name a run record")
    .nullable().default(null),
  // The commit that landed the record and its parent, which the final pass certifies against.
  record_commit: z.strictObject({ base: CommitShaSchema, commit: CommitShaSchema }).nullable().default(null),
}).refine(value => value.record_commit === null || value.record_file !== null, {
  message: "a landed record names the file the snapshot must hold", path: ["record_file"],
}).meta(meta("Declare the snapshot publication API."));
export type PublishLiveSnapshotRequest = z.input<typeof PublishLiveSnapshotRequestSchema>;

export const PublishLiveSnapshotResultSchema = z.strictObject({
  version: z.literal(LIVE_CONTRACT_VERSION),
  snapshot: LiveSnapshotReportSchema,
  // Set only for a final pass whose pushed tree is a complete snapshot of the recorded inputs.
  key: DeliveryKeySchema.nullable(),
}).meta(meta("Declare the snapshot publication API."));
export type PublishLiveSnapshotResult = z.infer<typeof PublishLiveSnapshotResultSchema>;

// Step outcomes arrive as GitHub spells them; the row builder maps them into closed sets.
const WorkflowTextSchema = z.string().max(64);

export const RecordLiveRunRequestSchema = z.strictObject({
  version: z.literal(LIVE_CONTRACT_VERSION),
  workflow_run_id: CountSchema,
  workflow_run_attempt: PositiveCountSchema,
  trigger_event: WorkflowTextSchema,
  publish_outcome: WorkflowTextSchema,
  // Null when the publication step left no report.
  snapshot: LiveSnapshotReportSchema.nullable(),
}).meta(meta("Declare the run record API."));
export type RecordLiveRunRequest = z.infer<typeof RecordLiveRunRequestSchema>;

export const RecordDeliverySchema = z.strictObject({
  status: z.enum([
    "landed", "already-on-main", "no-changes", "stale", "lost", "integrity-refused", "refused", "preparation-failure",
  ]),
  base: CommitShaSchema.nullable(),
  commit: CommitShaSchema.nullable(),
  push_count: CountSchema,
  refusal_paths: z.array(z.string()),
  detail: z.string(),
});

export const RecordLiveRunResultSchema = z.strictObject({
  version: z.literal(LIVE_CONTRACT_VERSION),
  date: DateStampSchema,
  status: LiveTelemetryRunRowSchema.shape.status,
  file: RelPathSchema,
  // Null when the listener was started to write without delivering.
  delivery: RecordDeliverySchema.nullable(),
}).meta(meta("Declare the run record API."));
export type RecordLiveRunResult = z.infer<typeof RecordLiveRunResultSchema>;

export const LiveRefusalCodeSchema = z.enum([
  "LIVE_INVALID_REQUEST",
  "LIVE_BODY_TOO_LARGE",
  "LIVE_BRANCH_REFUSED",
  "LIVE_NAME_FAILED",
  "LIVE_PUBLISH_FAILED",
  "LIVE_RECORD_FAILED",
]);
export type LiveRefusalCode = z.infer<typeof LiveRefusalCodeSchema>;

export const LiveRefusalSchema = z.strictObject({
  version: z.literal(LIVE_CONTRACT_VERSION),
  status: z.literal("refused"),
  code: LiveRefusalCodeSchema,
}).meta(meta("Declare safe refusals."));

export const LiveHealthSchema = z.strictObject({
  version: z.literal(LIVE_CONTRACT_VERSION),
  status: z.literal("ok"),
  limits: z.strictObject({
    max_request_bytes: z.int().positive(),
    body_read_timeout_ms: z.int().positive(),
  }),
}).meta(meta("Declare health."));
export type LiveHealth = z.infer<typeof LiveHealthSchema>;
