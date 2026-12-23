/** What may a caller ask the publication API, and what may it answer? */
import { z } from "zod";
import {
  CommitShaSchema, CountSchema, DateStampSchema, PagesDecisionReasonSchema, PagesOutcomeSchema, TimestampSchema,
} from "@idhazh/common-contracts";

export const PAGES_CONTRACT_VERSION = "2026-12-23" as const;

const meta = {
  version: PAGES_CONTRACT_VERSION,
  readCompatibility: "current_only; the workflow caller and the API change together",
  changelog: [{ version: PAGES_CONTRACT_VERSION, change: "Declare the publication decision API." }],
};

// Request and result values are written to the runner's step outputs, so none may span lines.
const LineSchema = z.string().min(1).max(255).regex(/^[^\r\n]+$/);

export const DecidePublicationRequestSchema = z.strictObject({
  version: z.literal(PAGES_CONTRACT_VERSION),
  event_name: z.string().regex(/^[a-z_]{1,64}$/),
  tip: CommitShaSchema,
  dispatched_ref: LineSchema,
  default_branch: LineSchema,
  repository: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
}).meta(meta);
export type DecidePublicationRequest = z.infer<typeof DecidePublicationRequestSchema>;

export const PublicationEvidenceSchema = z.strictObject({
  conclusion: z.enum(["success", "not_verified", "blocked"]),
  checked: CommitShaSchema.nullable(),
  deployed: CommitShaSchema.nullable(),
}).refine(value => (value.conclusion === "success") === (value.checked !== null), {
  message: "only a successful CI conclusion names a checked commit",
  path: ["checked"],
});
export type PublicationEvidence = z.infer<typeof PublicationEvidenceSchema>;

export const DecidePublicationResultSchema = z.strictObject({
  version: z.literal(PAGES_CONTRACT_VERSION),
  publish: z.boolean(),
  ref: CommitShaSchema,
  reason_code: PagesDecisionReasonSchema,
  reason: LineSchema,
  evidence: PublicationEvidenceSchema.nullable(),
}).meta(meta);
export type DecidePublicationResult = z.infer<typeof DecidePublicationResultSchema>;

export const PagesRefusalCodeSchema = z.enum([
  "PAGES_INVALID_REQUEST",
  "PAGES_BODY_TOO_LARGE",
  "PAGES_GITHUB_UNAVAILABLE",
  "PAGES_GITHUB_ANSWER_INVALID",
  "PAGES_DECISION_FAILED",
  "PAGES_RECORD_FAILED",
]);
export type PagesRefusalCode = z.infer<typeof PagesRefusalCodeSchema>;

export const PagesRefusalSchema = z.strictObject({
  version: z.literal(PAGES_CONTRACT_VERSION),
  status: z.literal("refused"),
  code: PagesRefusalCodeSchema,
}).meta(meta);

export const RECORD_CONTRACT_VERSION = "2026-12-23" as const;

const recordMeta = {
  version: RECORD_CONTRACT_VERSION,
  readCompatibility: "current_only; the workflow caller and the API change together",
  changelog: [{ version: RECORD_CONTRACT_VERSION, change: "Declare the run record API." }],
};

// Job names and results arrive as GitHub spells them; the row builder maps them into closed sets.
const WorkflowTextSchema = z.string().max(64);

export const RecordPublicationRequestSchema = z.strictObject({
  version: z.literal(RECORD_CONTRACT_VERSION),
  workflow_run_id: z.int().positive(),
  workflow_run_attempt: z.int().positive(),
  trigger_event: WorkflowTextSchema,
  target_sha: WorkflowTextSchema,
  publish_decided: z.boolean().nullable(),
  reason_code: WorkflowTextSchema,
  decide_result: WorkflowTextSchema,
  build_result: WorkflowTextSchema,
  deploy_result: WorkflowTextSchema,
  site_bytes: CountSchema.nullable(),
  site_files: CountSchema.nullable(),
  recorded_at_utc: TimestampSchema.optional(),
}).meta(recordMeta);
export type RecordPublicationRequest = z.infer<typeof RecordPublicationRequestSchema>;

export const RecordDeliverySchema = z.strictObject({
  status: z.enum([
    "landed", "already-on-main", "no-changes", "stale", "lost", "integrity-refused", "refused", "preparation-failure",
  ]),
  commit: z.string().nullable(),
  push_count: CountSchema,
  refusal_paths: z.array(z.string()),
  detail: z.string(),
});

export const RecordPublicationResultSchema = z.strictObject({
  version: z.literal(RECORD_CONTRACT_VERSION),
  date: DateStampSchema,
  outcome: PagesOutcomeSchema,
  decision_reason: PagesDecisionReasonSchema,
  files: z.array(z.string()),
  // Null when the listener was started to write without delivering.
  delivery: RecordDeliverySchema.nullable(),
}).meta(recordMeta);
export type RecordPublicationResult = z.infer<typeof RecordPublicationResultSchema>;

export const PagesHealthSchema = z.strictObject({
  version: z.literal(PAGES_CONTRACT_VERSION),
  status: z.literal("ok"),
  limits: z.strictObject({
    max_request_bytes: z.int().positive(),
    body_read_timeout_ms: z.int().positive(),
  }),
}).meta(meta);
export type PagesHealth = z.infer<typeof PagesHealthSchema>;
