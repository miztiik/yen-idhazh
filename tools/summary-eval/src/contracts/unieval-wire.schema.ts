/** Which strict wire schemas describe standalone UniEval configuration, health, requests, results, and server events? */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readTraceContext } from "@idhazh/common-contracts";
import { z } from "zod";
import { MillisecondsSchema, ScoreSchema, Uuid4Schema } from "./faithfulness-wire.schema";
import {
  ContextIdentitySchema,
  LoggingSettingsSchema,
  NonblankTextSchema,
  PromptFileSchema,
  RelativePosixPathSchema,
} from "./workflow-settings.schema";

export const SUMMARY_EVALUATOR_HTTP_VERSION = "2026-11-05" as const;
export const SUMMARY_EVALUATOR_API_PREFIX = `/api/${SUMMARY_EVALUATOR_HTTP_VERSION}` as const;
export const UNIEVAL_EVALUATE_PATH = `${SUMMARY_EVALUATOR_API_PREFIX}/evaluate-summary-unieval` as const;
export const UNIEVAL_HEALTH_PATH = `${SUMMARY_EVALUATOR_API_PREFIX}/get-unieval-health` as const;
export const SUMMARY_EVALUATOR_HEALTH_PATH = `${SUMMARY_EVALUATOR_API_PREFIX}/get-summary-evaluator-health` as const;
export const SUMMARY_EVALUATOR_SCHEMA_PATH = `${SUMMARY_EVALUATOR_API_PREFIX}/get-summary-evaluator-schema` as const;

export const SUMMARY_EVALUATOR_SERVER_VERSION = "2026-12-17" as const;
export const UNIEVAL_VERSION = "2026-11-04" as const;
export const UNIEVAL_SCORING_VERSION = "2026-11-08" as const;
export const UNIEVAL_RESULT_VERSION = "2026-11-09" as const;
export const DEFAULT_SUMMARY_EVALUATOR_API_PATH = "config/summary-evals/api.json" as const;
export const DEFAULT_UNIEVAL_SETTINGS_PATH = "config/summary-evals/unieval-evaluator/settings.json" as const;

const PositiveInt = z.int().positive();
const NonnegativeInt = z.int().nonnegative();
const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);
const CommitIdSchema = z.string().regex(/^[0-9a-f]{40}$/);
const ModelReferenceSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)?$/);
const AssetNameSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);

export const UNIEVAL_DIMENSIONS = ["fluency", "coherence", "relevance", "consistency"] as const;
export const UnievalDimensionSchema = z.enum(["fluency", "coherence", "consistency", "relevance"]);
export type UnievalDimension = z.infer<typeof UnievalDimensionSchema>;

export const SourceModeSchema = z.enum(["all_source_windows", "full_source_prompt"]);
export type SourceMode = z.infer<typeof SourceModeSchema>;

export const RelevanceSkipReasonSchema = z.enum(["disabled", "reference_not_supplied"]);
export type RelevanceSkipReason = z.infer<typeof RelevanceSkipReasonSchema>;

export const ListenerSettingsSchema = z.strictObject({
  host: z.enum(["127.0.0.1", "::1"]),
  port: z.int().min(1).max(65535),
  max_body_bytes: PositiveInt,
  body_read_timeout_ms: PositiveInt,
});
export type ListenerSettings = z.infer<typeof ListenerSettingsSchema>;

const CurrentApiDeploymentSchema = z.strictObject({
  version: z.literal(SUMMARY_EVALUATOR_SERVER_VERSION),
  listeners: z.strictObject({
    unieval: ListenerSettingsSchema,
  }),
  logging: LoggingSettingsSchema,
  propagate_trace_context: z.boolean(),
  log_directory: RelativePosixPathSchema,
  shutdown_timeout_ms: PositiveInt,
});

const PreviousTracedApiDeploymentSchema = z.strictObject({
  version: z.literal("2026-11-08"),
  listeners: z.strictObject({
    hhem: ListenerSettingsSchema,
    unieval: ListenerSettingsSchema,
  }),
  logging: LoggingSettingsSchema,
  propagate_trace_context: z.boolean(),
  log_directory: RelativePosixPathSchema,
  shutdown_timeout_ms: PositiveInt,
}).refine(
  value => !(value.listeners.hhem.host === value.listeners.unieval.host && value.listeners.hhem.port === value.listeners.unieval.port),
  "Scorer API listeners must not collide",
);

const PreviousUntracedTwoListenerDeploymentSchema = z.strictObject({
  version: z.literal("2026-11-07"),
  listeners: z.strictObject({
    hhem: ListenerSettingsSchema,
    unieval: ListenerSettingsSchema,
  }),
  logging: LoggingSettingsSchema,
  log_directory: RelativePosixPathSchema,
  shutdown_timeout_ms: PositiveInt,
}).refine(
  value => !(value.listeners.hhem.host === value.listeners.unieval.host && value.listeners.hhem.port === value.listeners.unieval.port),
  "Scorer API listeners must not collide",
);

const PreviousUntracedThreeListenerDeploymentSchema = z.strictObject({
  version: z.literal("2026-11-07"),
  listeners: z.strictObject({
    hhem: ListenerSettingsSchema,
    unieval: ListenerSettingsSchema,
    coverage: ListenerSettingsSchema,
  }),
  logging: LoggingSettingsSchema,
  log_directory: RelativePosixPathSchema,
  shutdown_timeout_ms: PositiveInt,
}).refine(value => {
  const keys = new Set([
    `${value.listeners.hhem.host}:${value.listeners.hhem.port}`,
    `${value.listeners.unieval.host}:${value.listeners.unieval.port}`,
    `${value.listeners.coverage.host}:${value.listeners.coverage.port}`,
  ]);
  return keys.size === 3;
}, "Scorer API listeners must not collide");

export const ApiDeploymentConfigurationSchema = z.union([
  CurrentApiDeploymentSchema,
  PreviousTracedApiDeploymentSchema,
  PreviousUntracedTwoListenerDeploymentSchema,
  PreviousUntracedThreeListenerDeploymentSchema,
]).meta({
  version: SUMMARY_EVALUATOR_SERVER_VERSION,
  readCompatibility: "resolve unieval from 2026-12-17, 2026-11-08, or frozen 2026-11-07 listener configurations",
  changelog: [
    { version: SUMMARY_EVALUATOR_SERVER_VERSION, change: "Narrow live evaluator listener settings to standalone UniEval." },
    { version: "2026-11-08", change: "Configure actual API and worker trace propagation." },
    { version: "2026-11-07", change: "Separate HHEM and UniEval listeners." },
  ],
});

export interface ResolvedUnievalApiSettings {
  readonly version: typeof SUMMARY_EVALUATOR_SERVER_VERSION;
  readonly listener: ListenerSettings;
  readonly enabled_routes: readonly ["unieval"];
  readonly logging: z.infer<typeof LoggingSettingsSchema>;
  readonly propagate_trace_context: boolean;
  readonly log_directory: string;
  readonly shutdown_timeout_ms: number;
}

export function loadUnievalApiSettings(
  root: string,
  apiSettingsPath = DEFAULT_SUMMARY_EVALUATOR_API_PATH,
): ResolvedUnievalApiSettings {
  const raw: unknown = JSON.parse(readFileSync(join(root, apiSettingsPath), "utf8"));
  const parsed = ApiDeploymentConfigurationSchema.parse(raw);
  return {
    version: SUMMARY_EVALUATOR_SERVER_VERSION,
    listener: parsed.listeners.unieval,
    enabled_routes: ["unieval"],
    logging: parsed.logging,
    propagate_trace_context: "propagate_trace_context" in parsed ? parsed.propagate_trace_context : false,
    log_directory: parsed.log_directory,
    shutdown_timeout_ms: parsed.shutdown_timeout_ms,
  };
}

export const UnievalControlsSchema = z.strictObject({
  consistency_source_mode: SourceModeSchema,
  evaluate_relevance: z.boolean().default(false),
  max_input_tokens: PositiveInt,
  source_window_tokens: PositiveInt,
  source_overlap_tokens: NonnegativeInt,
  max_source_windows: PositiveInt,
  max_comparisons: PositiveInt,
}).refine(value => value.source_overlap_tokens < value.source_window_tokens, {
  path: ["source_overlap_tokens"],
  message: "Source overlap must be smaller than its target window",
});
export type UnievalControls = z.infer<typeof UnievalControlsSchema>;

export const EffectiveUnievalControlsSchema = z.strictObject({
  consistency_source_mode: SourceModeSchema,
  evaluate_relevance: z.boolean(),
  max_input_tokens: PositiveInt,
  source_window_tokens: PositiveInt,
  source_overlap_tokens: NonnegativeInt,
  max_source_windows: PositiveInt,
  max_comparisons: PositiveInt,
  source_budget_tokens: PositiveInt.nullable(),
}).refine(value => value.source_overlap_tokens < value.source_window_tokens, {
  path: ["source_overlap_tokens"],
  message: "Source overlap must be smaller than its target window",
}).meta({
  version: UNIEVAL_SCORING_VERSION,
  readCompatibility: "read frozen four-score results by their original version",
  changelog: [
    { version: UNIEVAL_SCORING_VERSION, change: "Select relevance explicitly and complete applicable scores." },
    { version: UNIEVAL_VERSION, change: "Declare four-score evaluation with complete source handling." },
  ],
});
export type EffectiveUnievalControls = z.infer<typeof EffectiveUnievalControlsSchema>;

export const UnievalWorkerSettingsSchema = z.strictObject({
  startup_timeout_ms: PositiveInt,
  replacement_timeout_ms: PositiveInt,
  stop_grace_ms: PositiveInt,
  forced_stop_ms: PositiveInt,
  shutdown_timeout_ms: PositiveInt,
  max_proc_identity_bytes: PositiveInt,
  max_reply_bytes: PositiveInt,
});
export type UnievalWorkerSettings = z.infer<typeof UnievalWorkerSettingsSchema>;

export const AuthoredUnievalSettingsSchema = z.strictObject({
  version: z.literal(UNIEVAL_SCORING_VERSION),
  assets: z.strictObject({
    model: z.strictObject({
      reference: ModelReferenceSchema,
      revision: CommitIdSchema,
      files: z.array(AssetNameSchema).min(1).refine(
        files => new Set(files).size === files.length,
        "Asset files must be distinct",
      ),
    }),
    reference_code_revision: CommitIdSchema,
    cache_directory: RelativePosixPathSchema,
    sentences: z.strictObject({
      archive_url: NonblankTextSchema.refine(url => url.startsWith("https://"), "Expected HTTPS archive URL"),
      archive_sha256: Sha256Schema,
      max_archive_bytes: PositiveInt,
      download_timeout_ms: PositiveInt,
      files: z.array(RelativePosixPathSchema).min(1).refine(
        files => new Set(files).size === files.length,
        "Sentence resource files must be distinct",
      ),
      language: ContextIdentitySchema,
    }),
  }),
  prompt_files: z.strictObject({
    fluency: PromptFileSchema,
    coherence: PromptFileSchema,
    consistency: PromptFileSchema,
    relevance: PromptFileSchema,
  }),
  prompts: z.strictObject({
    positive_answer: NonblankTextSchema,
    negative_answer: NonblankTextSchema,
  }).refine(value => value.positive_answer !== value.negative_answer, "Positive and negative answers must differ"),
  scoring: UnievalControlsSchema,
  queue: z.strictObject({
    capacity: PositiveInt,
    wait_timeout_ms: PositiveInt,
    retry_after_seconds: PositiveInt,
  }),
  evaluation: z.strictObject({
    timeout_ms: PositiveInt,
  }),
  worker: UnievalWorkerSettingsSchema,
}).meta({
  version: UNIEVAL_SCORING_VERSION,
  readCompatibility: "current_only; resolve files and explicit scorer defaults",
  changelog: [
    { version: UNIEVAL_SCORING_VERSION, change: "Default relevance off and consistency to complete-source sentences." },
    { version: "2026-11-07", change: "Name question files separately from answer tokens." },
    { version: UNIEVAL_VERSION, change: "Declare assets, inline questions and scorer controls." },
  ],
});
export type AuthoredUnievalSettings = z.infer<typeof AuthoredUnievalSettingsSchema>;

export interface LoadedUnievalCallerSettings extends AuthoredUnievalSettings {
  readonly api: ResolvedUnievalApiSettings;
}

export function loadUnievalCallerSettings(
  root: string,
  apiSettingsPath = DEFAULT_SUMMARY_EVALUATOR_API_PATH,
  unievalSettingsPath = DEFAULT_UNIEVAL_SETTINGS_PATH,
): LoadedUnievalCallerSettings {
  const api = loadUnievalApiSettings(root, apiSettingsPath);
  const raw: unknown = JSON.parse(readFileSync(join(root, unievalSettingsPath), "utf8"));
  const unieval = AuthoredUnievalSettingsSchema.parse(raw);
  if (api.shutdown_timeout_ms < unieval.worker.shutdown_timeout_ms) {
    throw new Error("API shutdown_timeout_ms cannot be shorter than worker shutdown_timeout_ms.");
  }
  return { ...unieval, api };
}

export const UnievalRequestSchema = z.strictObject({
  source_text: NonblankTextSchema,
  summary_text: NonblankTextSchema,
  reference_summary_text: NonblankTextSchema.optional(),
  evaluate_relevance: z.boolean().optional(),
  consistency_source_mode: SourceModeSchema.optional(),
  request_id: Uuid4Schema.optional(),
  correlation_id: Uuid4Schema.optional(),
}).meta({
  version: UNIEVAL_SCORING_VERSION,
  readCompatibility: "read frozen four-score results by their original version",
  changelog: [
    { version: UNIEVAL_SCORING_VERSION, change: "Select relevance explicitly and complete applicable scores." },
    { version: UNIEVAL_VERSION, change: "Declare four-score evaluation with complete source handling." },
  ],
});
export type UnievalRequest = z.infer<typeof UnievalRequestSchema>;

export const PinUnavailableReasonSchema = z.enum([
  "unsupported_platform",
  "process_not_found",
  "process_read_failed",
  "process_identity_invalid",
  "process_identity_too_large",
]);

export const StartTicksSchema = z.string().regex(/^[0-9]+$/);

export const WorkerIdentitySchema = z.strictObject({
  generation: PositiveInt,
  pid: PositiveInt,
  start_ticks: StartTicksSchema.nullable(),
  pin_unavailable_reason: PinUnavailableReasonSchema.nullable(),
}).refine(
  value => (value.start_ticks === null) !== (value.pin_unavailable_reason === null),
  "start_ticks requires a pin or an unavailable reason, not both",
);
export type WorkerIdentity = z.infer<typeof WorkerIdentitySchema>;

const NonblankBoundedVersionSchema = NonblankTextSchema.refine(v => v.length <= 128, "Version string exceeds 128 chars");

export const UnievalModelIdentitySchema = z.strictObject({
  reference: ModelReferenceSchema,
  configured_revision: CommitIdSchema,
  loaded_revision: CommitIdSchema,
  tokenizer_revision: CommitIdSchema,
  reference_code_revision: CommitIdSchema,
  runtime_versions: z.strictObject({
    python: NonblankBoundedVersionSchema,
    pytorch: NonblankBoundedVersionSchema,
    transformers: NonblankBoundedVersionSchema,
    tokenizers: NonblankBoundedVersionSchema,
    nltk: NonblankBoundedVersionSchema,
  }),
}).refine(
  value => value.configured_revision === value.loaded_revision && value.tokenizer_revision === value.loaded_revision,
  "Loaded weights and tokenizer must match the configured revision",
);
export type UnievalModelIdentity = z.infer<typeof UnievalModelIdentitySchema>;

export const UNIEVAL_ERROR_POLICIES = {
  INVALID_JSON: { httpStatus: 400, message: "The request body is not valid JSON." },
  INVALID_REQUEST: { httpStatus: 400, message: "The request does not match the evaluation contract." },
  INPUT_TIMEOUT: { httpStatus: 408, message: "The request body was not received before its deadline." },
  BODY_TOO_LARGE: { httpStatus: 413, message: "The request body exceeds the configured byte limit." },
  UNSUPPORTED_MEDIA: { httpStatus: 415, message: "The request requires unencoded UTF-8 JSON." },
  ORIGIN_FORBIDDEN: { httpStatus: 403, message: "Browser-origin requests are not accepted." },
  HOST_FORBIDDEN: { httpStatus: 403, message: "The request host is not accepted." },
  WINDOW_LIMIT_EXCEEDED: { httpStatus: 400, message: "The comparison exceeds the configured window limit." },
  QUEUE_FULL: { httpStatus: 429, message: "The waiting queue has no available reservation." },
  QUEUE_TIMEOUT: { httpStatus: 503, message: "The request expired while waiting for evaluation." },
  SERVICE_DISABLED: { httpStatus: 503, message: "The evaluation service is disabled." },
  SERVICE_STOPPED: { httpStatus: 503, message: "The evaluation service is stopping." },
  WORKER_NOT_READY: { httpStatus: 503, message: "The scoring process is not ready." },
  MODEL_LOAD_FAILED: { httpStatus: 500, message: "The scoring model could not be loaded." },
  MODEL_IDENTITY_CHANGED: { httpStatus: 500, message: "The loaded model identity changed." },
  MODEL_SCORING_FAILED: { httpStatus: 500, message: "The scoring model could not finish the window." },
  INVALID_MODEL_OUTPUT: { httpStatus: 500, message: "The scoring model returned an invalid score." },
  WORKER_EXITED: { httpStatus: 500, message: "The scoring process exited before completing its work." },
  WORKER_PROTOCOL_FAILED: { httpStatus: 500, message: "The scoring process returned an invalid packet." },
  WORKER_STOP_FAILED: { httpStatus: 500, message: "The scoring process exit could not be confirmed." },
  EVALUATION_TIMEOUT: { httpStatus: 504, message: "The evaluation exceeded its configured deadline." },
  CLIENT_DISCONNECTED: { httpStatus: null, message: "The caller disconnected before delivery." },
  LOGGING_FAILED: { httpStatus: 500, message: "The terminal evaluation event could not be written." },
  INTERNAL_ERROR: { httpStatus: 500, message: "The evaluation could not be completed." },
  SUMMARY_SENTENCE_TOO_LONG: { httpStatus: 400, message: "A complete summary sentence exceeds the configured prompt allowance." },
  COHERENCE_INPUT_TOO_LONG: { httpStatus: 400, message: "The complete source and summary exceed the coherence prompt allowance." },
  RELEVANCE_INPUT_TOO_LONG: { httpStatus: 400, message: "The complete reference and summary exceed the relevance prompt allowance." },
  CONSISTENCY_INPUT_TOO_LONG: { httpStatus: 400, message: "The complete consistency prompt exceeds the configured allowance." },
  COMPARISON_LIMIT_EXCEEDED: { httpStatus: 400, message: "The evaluation exceeds the configured comparison allowance." },
  TOKENIZER_FAILED: { httpStatus: 500, message: "The declared local text resources could not be used." },
  MODEL_INPUT_TOO_LONG: { httpStatus: 400, message: "The complete model input exceeds the configured token allowance." },
  WINDOW_BUDGET_INSUFFICIENT: {
    httpStatus: 400,
    message: "Source windows cannot reserve forward progress and required overlap within the configured input allowance.",
  },
} as const;

export type UnievalErrorCode = keyof typeof UNIEVAL_ERROR_POLICIES;

export const UNIEVAL_INPUT_SIZE_CODES = new Set<UnievalErrorCode>([
  "SUMMARY_SENTENCE_TOO_LONG",
  "COHERENCE_INPUT_TOO_LONG",
  "CONSISTENCY_INPUT_TOO_LONG",
  "RELEVANCE_INPUT_TOO_LONG",
]);

export const UnievalHealthErrorCodeSchema = z.enum([
  "INVALID_JSON",
  "INVALID_REQUEST",
  "INPUT_TIMEOUT",
  "BODY_TOO_LARGE",
  "UNSUPPORTED_MEDIA",
  "ORIGIN_FORBIDDEN",
  "HOST_FORBIDDEN",
  "WINDOW_LIMIT_EXCEEDED",
  "QUEUE_FULL",
  "QUEUE_TIMEOUT",
  "SERVICE_DISABLED",
  "SERVICE_STOPPED",
  "WORKER_NOT_READY",
  "MODEL_LOAD_FAILED",
  "MODEL_IDENTITY_CHANGED",
  "MODEL_SCORING_FAILED",
  "INVALID_MODEL_OUTPUT",
  "WORKER_EXITED",
  "WORKER_PROTOCOL_FAILED",
  "WORKER_STOP_FAILED",
  "EVALUATION_TIMEOUT",
  "CLIENT_DISCONNECTED",
  "LOGGING_FAILED",
  "INTERNAL_ERROR",
  "SUMMARY_SENTENCE_TOO_LONG",
  "COHERENCE_INPUT_TOO_LONG",
  "RELEVANCE_INPUT_TOO_LONG",
  "CONSISTENCY_INPUT_TOO_LONG",
  "COMPARISON_LIMIT_EXCEEDED",
  "TOKENIZER_FAILED",
]);

export const UnievalErrorCodeSchema = z.enum([
  ...UnievalHealthErrorCodeSchema.options,
  "MODEL_INPUT_TOO_LONG",
  "WINDOW_BUDGET_INSUFFICIENT",
]);

export const UnievalErrorSchema = z.strictObject({
  code: UnievalErrorCodeSchema,
  dimension: UnievalDimensionSchema.nullable(),
  index: NonnegativeInt.nullable(),
  message: z.string(),
  input_tokens: NonnegativeInt.nullable().default(null),
  allowed_tokens: PositiveInt.nullable().default(null),
}).superRefine((value, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: "custom", message });
  if (value.message !== UNIEVAL_ERROR_POLICIES[value.code].message) {
    fail("The error requires its fixed safe message");
  }
  if (value.code === "WINDOW_BUDGET_INSUFFICIENT" && (value.dimension !== "consistency" || value.index !== null)) {
    fail("Window geometry requires consistency planning, not a comparison");
  }
  if ((value.input_tokens === null) !== (value.allowed_tokens === null)) {
    fail("Input and allowance measurements must be supplied together");
  }
  if (value.code === "MODEL_INPUT_TOO_LONG" && value.input_tokens === null) {
    fail("Predictor refusal requires an assembled-input measurement");
  }
  if (value.input_tokens !== null && value.allowed_tokens !== null) {
    if (value.input_tokens <= value.allowed_tokens) {
      fail("A measured refusal must exceed its configured allowance");
    }
    if (value.code === "MODEL_INPUT_TOO_LONG") {
      if (value.dimension !== null || value.index !== null) fail("Predictor refusal has no comparison identity");
    } else if (
      value.index === null
      || (value.code === "SUMMARY_SENTENCE_TOO_LONG" && value.dimension !== "fluency" && value.dimension !== "consistency")
      || (value.code === "COHERENCE_INPUT_TOO_LONG" && value.dimension !== "coherence")
      || (value.code === "RELEVANCE_INPUT_TOO_LONG" && value.dimension !== "relevance")
      || (value.code === "CONSISTENCY_INPUT_TOO_LONG" && value.dimension !== "consistency")
      || !UNIEVAL_INPUT_SIZE_CODES.has(value.code)
    ) {
      fail("Measured refusal requires its affected dimension and comparison");
    }
  }
}).meta({
  version: UNIEVAL_RESULT_VERSION,
  readCompatibility: "unmeasured errors may omit both token fields",
  changelog: [
    { version: UNIEVAL_RESULT_VERSION, change: "Pair assembled input counts with their configured allowance." },
    { version: UNIEVAL_VERSION, change: "Declare fixed body-free failure messages." },
  ],
});
export type UnievalError = z.infer<typeof UnievalErrorSchema>;

export const SourceSpanSchema = z.strictObject({
  start: NonnegativeInt,
  end: PositiveInt,
}).refine(value => value.start < value.end, "Source spans must be nonempty and forward");
export type SourceSpan = z.infer<typeof SourceSpanSchema>;

export const DimensionWorkSchema = z.strictObject({
  planned: PositiveInt.nullable().default(null),
  completed: NonnegativeInt.default(0),
}).superRefine((value, ctx) => {
  if (value.completed > 0 && value.planned === null) {
    ctx.addIssue({ code: "custom", message: "Completed work requires a plan" });
  }
  if (value.planned !== null && value.completed > value.planned) {
    ctx.addIssue({ code: "custom", message: "Completed work cannot exceed its plan" });
  }
});

export const UnievalWorkSchema = z.strictObject({
  fluency: DimensionWorkSchema.default({ planned: null, completed: 0 }),
  coherence: DimensionWorkSchema.default({ planned: null, completed: 0 }),
  consistency: DimensionWorkSchema.default({ planned: null, completed: 0 }),
  relevance: DimensionWorkSchema.default({ planned: null, completed: 0 }),
  summary_sentences: PositiveInt.nullable().default(null),
  source_characters: PositiveInt.nullable().default(null),
  source_spans: z.array(SourceSpanSchema).default([]),
}).superRefine((value, ctx) => {
  if (value.source_spans.length > 0) {
    if (value.source_characters === null || value.source_spans[0]!.start !== 0) {
      ctx.addIssue({ code: "custom", message: "A source plan must begin at the source start" });
      return;
    }
    let end = 0;
    let start = -1;
    for (const span of value.source_spans) {
      if (span.start > end || span.start <= start || span.end <= end) {
        ctx.addIssue({ code: "custom", message: "Source spans must advance without a gap" });
        return;
      }
      start = span.start;
      end = span.end;
    }
    if (end !== value.source_characters) {
      ctx.addIssue({ code: "custom", message: "A source plan must cover the complete source" });
    }
  }
});
export type UnievalWork = z.infer<typeof UnievalWorkSchema>;

export const UnievalScoresSchema = z.strictObject({
  fluency: ScoreSchema.nullable().default(null),
  coherence: ScoreSchema.nullable().default(null),
  consistency: ScoreSchema.nullable().default(null),
  relevance: ScoreSchema.nullable().default(null),
});
export type UnievalScores = z.infer<typeof UnievalScoresSchema>;

export const UnievalTimingsSchema = z.strictObject({
  queue_wait: MillisecondsSchema.nullable().default(null),
  scoring: MillisecondsSchema.nullable().default(null),
  total: MillisecondsSchema.nullable().default(null),
});

export const UnievalResultSchema = z.strictObject({
  version: z.literal(UNIEVAL_RESULT_VERSION),
  status: z.enum(["complete", "partial", "failed"]),
  execution_id: Uuid4Schema,
  request_id: Uuid4Schema.nullable(),
  correlation_id: Uuid4Schema.nullable(),
  reference_summary_sha256: Sha256Schema.nullable(),
  relevance_skip_reason: RelevanceSkipReasonSchema.nullable(),
  model: UnievalModelIdentitySchema.nullable(),
  worker: WorkerIdentitySchema.nullable(),
  effective_settings: EffectiveUnievalControlsSchema.nullable(),
  scores: UnievalScoresSchema,
  work: UnievalWorkSchema,
  timings_ms: UnievalTimingsSchema,
  errors: z.array(UnievalErrorSchema),
}).superRefine((value, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: "custom", message });
  if (
    value.errors.some(
      error =>
        error.code === "MODEL_INPUT_TOO_LONG"
        || (
          error.allowed_tokens !== null
          && (value.effective_settings === null || error.allowed_tokens !== value.effective_settings.max_input_tokens)
        ),
    )
  ) {
    fail("Input refusals require public dimensions and resolved allowances");
  }
  if (
    value.errors.some(error => error.code === "WINDOW_BUDGET_INSUFFICIENT")
    && (
      value.effective_settings === null
      || value.effective_settings.consistency_source_mode !== "all_source_windows"
      || value.work.consistency.planned !== null
      || value.work.source_spans.length > 0
    )
  ) {
    fail("Window geometry requires a refused explicit source-window plan");
  }
  for (const error of value.errors) {
    if (error.input_tokens === null) continue;
    let comparisons: number | null = 1;
    if (
      error.dimension === "fluency"
      || (error.dimension === "consistency" && error.code === "SUMMARY_SENTENCE_TOO_LONG")
    ) {
      comparisons = value.work.summary_sentences;
    } else if (error.dimension === "consistency") {
      comparisons = value.work.summary_sentences !== null
        ? value.work.summary_sentences * value.work.source_spans.length
        : null;
    }
    if (
      error.dimension === null
      || error.index === null
      || comparisons === null
      || error.index >= comparisons
    ) {
      fail("A measured refusal requires its actual comparison index");
    }
  }
  let expectedSkip: RelevanceSkipReason | null = null;
  if (value.effective_settings !== null) {
    expectedSkip = !value.effective_settings.evaluate_relevance
      ? "disabled"
      : value.reference_summary_sha256 === null
      ? "reference_not_supplied"
      : null;
  }
  if (value.relevance_skip_reason !== expectedSkip) {
    fail("A relevance skip requires the resolved selection and reference");
  }
  if (
    value.relevance_skip_reason !== null
    && (
      value.scores.relevance !== null
      || value.work.relevance.planned !== null
      || value.work.relevance.completed !== 0
      || value.errors.some(error => error.dimension === "relevance")
    )
  ) {
    fail("Skipped relevance cannot claim work, scores or failures");
  }
  const applicableScores = UNIEVAL_DIMENSIONS
    .filter(dimension => dimension !== "relevance" || value.relevance_skip_reason === null)
    .map(dimension => value.scores[dimension]);
  const hasScore = applicableScores.some(score => score !== null);
  const expectedStatus = applicableScores.every(score => score !== null) && value.errors.length === 0
    ? "complete"
    : hasScore
    ? "partial"
    : "failed";
  if (value.status !== expectedStatus || (value.status !== "complete" && value.errors.length === 0)) {
    fail("Status must describe all applicable dimensions and errors");
  }
  if (hasScore && (value.model === null || value.worker === null || value.effective_settings === null)) {
    fail("A score requires the observed model, worker and valid inputs");
  }
  if (value.scores.relevance !== null && value.reference_summary_sha256 === null) {
    fail("A relevance score requires an independent reference");
  }
  for (const dimension of UNIEVAL_DIMENSIONS) {
    if (value.scores[dimension] !== null) {
      const work = value.work[dimension];
      if (work.planned === null || work.completed !== work.planned) {
        fail("A score requires every planned comparison");
      }
      if (value.errors.some(error => error.dimension === dimension)) {
        fail("A failed dimension cannot carry a final score");
      }
    }
  }
}).meta({
  version: UNIEVAL_RESULT_VERSION,
  readCompatibility: "read frozen 2026-11-04 and 2026-11-08 results by exact version",
  changelog: [
    { version: UNIEVAL_RESULT_VERSION, change: "Retain measured input refusals and distinct window geometry." },
    { version: UNIEVAL_SCORING_VERSION, change: "Select relevance explicitly and complete applicable scores." },
    { version: UNIEVAL_VERSION, change: "Declare four-score evaluation with complete source handling." },
  ],
});
export type UnievalResult = z.infer<typeof UnievalResultSchema>;

export const UnievalHealthSchema = z.strictObject({
  version: z.literal(UNIEVAL_VERSION),
  service_instance_id: Uuid4Schema,
  status: z.enum(["loading", "ready", "stopping", "failed"]),
  model: UnievalModelIdentitySchema.nullable(),
  worker: WorkerIdentitySchema.nullable(),
  queue_depth: NonnegativeInt,
  queue_capacity: PositiveInt,
  failure_code: UnievalHealthErrorCodeSchema.nullable(),
}).superRefine((value, ctx) => {
  if (value.queue_depth > value.queue_capacity) {
    ctx.addIssue({ code: "custom", message: "Queue depth cannot exceed its configured capacity" });
  }
  if (value.status === "ready" && (value.model === null || value.worker === null || value.failure_code !== null)) {
    ctx.addIssue({ code: "custom", message: "Ready requires an observed loaded model and worker" });
  }
  if (value.status === "failed" && value.failure_code === null) {
    ctx.addIssue({ code: "custom", message: "Failed health requires a reason" });
  }
}).meta({
  version: UNIEVAL_VERSION,
  changelog: [
    { version: UNIEVAL_VERSION, change: "Declare four-score evaluation with complete source handling." },
  ],
});
export type UnievalHealth = z.infer<typeof UnievalHealthSchema>;

export const DisabledEvaluatorHealthSchema = z.strictObject({
  status: z.literal("disabled"),
  worker: z.null(),
  model: z.null(),
});

export const SummaryEvaluatorApiHealthSchema = z.strictObject({
  version: z.literal(SUMMARY_EVALUATOR_SERVER_VERSION),
  service_instance_id: Uuid4Schema,
  enabled_routes: z.array(z.literal("unieval")).refine(
    routes => new Set(routes).size === routes.length,
    "enabled_routes must contain distinct component names",
  ),
  status: z.enum(["disabled", "loading", "ready", "failed", "stopping"]),
  unieval: z.union([UnievalHealthSchema, DisabledEvaluatorHealthSchema]),
  log_file: RelativePosixPathSchema.nullable(),
  log_available: z.boolean(),
}).superRefine((value, ctx) => {
  if (value.status === "ready" && (value.enabled_routes.length === 0 || value.unieval.status !== "ready")) {
    ctx.addIssue({ code: "custom", message: "Ready requires every enabled component to be ready" });
  }
  if (value.status === "disabled" && value.enabled_routes.length > 0) {
    ctx.addIssue({ code: "custom", message: "Disabled requires an empty component selection" });
  }
  if (value.log_available && value.log_file === null) {
    ctx.addIssue({ code: "custom", message: "An available log requires its filename" });
  }
}).meta({
  version: SUMMARY_EVALUATOR_SERVER_VERSION,
  readCompatibility: "current_only; live health observations and disposable same-run caller evidence evolve together",
  changelog: [
    { version: SUMMARY_EVALUATOR_SERVER_VERSION, change: "Observe standalone UniEval health without retired Python HHEM." },
    { version: "2026-11-07", change: "Observe only HHEM and native UniEval health." },
  ],
});
export type SummaryEvaluatorApiHealth = z.infer<typeof SummaryEvaluatorApiHealthSchema>;

export const SummaryEvaluatorDiagnosticDataSchema = z.strictObject({
  component: z.enum(["api", "unieval", "coverage", "log"]),
  action: z.enum(["started", "ready", "completed", "stopped", "unavailable", "failed", "cancelled"]),
  level: z.enum(["INFO", "WARNING", "ERROR"]),
  code: z.string().regex(/^[A-Z][A-Z0-9_]{0,127}$/).nullable().default(null),
  http_status: z.int().min(100).max(599).nullable().default(null),
  execution_id: Uuid4Schema.nullable().default(null),
  duration_ms: MillisecondsSchema.nullable().default(null),
  log_file: RelativePosixPathSchema.nullable().default(null),
});

export const SummaryEvaluatorServerEventSchema = z.strictObject({
  specversion: z.literal("1.0"),
  id: Uuid4Schema,
  source: z.literal("/fastapi-server"),
  type: z.string(),
  time: z.iso.datetime({ offset: true }).refine(value => /(?:Z|[+-]00:00)$/.test(value), "Time must use UTC"),
  datacontenttype: z.literal("application/json"),
  traceparent: z.string().optional(),
  tracestate: z.string().optional(),
  data: SummaryEvaluatorDiagnosticDataSchema,
}).superRefine((value, ctx) => {
  if (value.traceparent === undefined) {
    if (value.tracestate !== undefined) {
      ctx.addIssue({ code: "custom", message: "tracestate requires traceparent" });
    }
  } else {
    const carrier: Record<string, string> = { traceparent: value.traceparent };
    if (value.tracestate !== undefined) carrier.tracestate = value.tracestate;
    const operation = readTraceContext(carrier);
    if (!operation) {
      ctx.addIssue({ code: "custom", message: "traceparent must contain valid W3C operation context" });
    } else if (value.tracestate !== undefined && value.tracestate !== operation.traceState) {
      ctx.addIssue({ code: "custom", message: "tracestate must be canonical W3C trace state" });
    }
  }
  const expectedType = `fastapi-server.${value.data.component}.${value.data.action}`;
  if (value.type !== expectedType) {
    ctx.addIssue({ code: "custom", message: "type must identify the declared native occurrence" });
  }
}).meta({
  version: SUMMARY_EVALUATOR_SERVER_VERSION,
  readCompatibility: "read_and_preserve; absent carriers stay omitted; present carriers must validate",
  changelog: [
    { version: SUMMARY_EVALUATOR_SERVER_VERSION, change: "Emit standalone UniEval and server diagnostics." },
    { version: "2026-11-08", change: "Read optional W3C carriers without changing native occurrences." },
  ],
});
export type SummaryEvaluatorServerEvent = z.infer<typeof SummaryEvaluatorServerEventSchema>;

export function resolveUnievalSelection(
  request: UnievalRequest,
  scoring: UnievalControls,
): { controls: UnievalControls; skipReason: RelevanceSkipReason | null } {
  const controls = UnievalControlsSchema.parse({
    ...scoring,
    consistency_source_mode: request.consistency_source_mode ?? scoring.consistency_source_mode,
    evaluate_relevance: request.evaluate_relevance ?? scoring.evaluate_relevance,
  });
  const skipReason: RelevanceSkipReason | null = !controls.evaluate_relevance
    ? "disabled"
    : request.reference_summary_text === undefined
    ? "reference_not_supplied"
    : null;
  return { controls, skipReason };
}

export function isValidUnievalWork(
  result: UnievalResult,
  request: UnievalRequest,
  scoring: UnievalControls,
): boolean {
  const { controls, skipReason } = resolveUnievalSelection(request, scoring);
  if (result.effective_settings !== null) {
    const { source_budget_tokens: _budget, ...observedControls } = result.effective_settings;
    if (
      observedControls.consistency_source_mode !== controls.consistency_source_mode
      || observedControls.evaluate_relevance !== controls.evaluate_relevance
      || observedControls.max_input_tokens !== controls.max_input_tokens
      || observedControls.source_window_tokens !== controls.source_window_tokens
      || observedControls.source_overlap_tokens !== controls.source_overlap_tokens
      || observedControls.max_source_windows !== controls.max_source_windows
      || observedControls.max_comparisons !== controls.max_comparisons
      || result.relevance_skip_reason !== skipReason
    ) {
      return false;
    }
  }
  const { work } = result;
  if (
    skipReason !== null
    && (
      work.relevance.planned !== null
      || work.relevance.completed !== 0
      || result.scores.relevance !== null
      || result.errors.some(error => error.dimension === "relevance")
    )
  ) {
    return false;
  }
  const hasScore = UNIEVAL_DIMENSIONS.some(dimension => result.scores[dimension] !== null);
  let valid = !hasScore || (
    work.source_characters === Array.from(request.source_text).length
    && work.summary_sentences !== null
  );
  if (work.consistency.planned !== null) {
    valid = valid
      && work.source_spans.length > 0
      && work.summary_sentences !== null
      && work.consistency.planned === work.summary_sentences * work.source_spans.length
      && (controls.consistency_source_mode !== "full_source_prompt" || work.source_spans.length === 1);
  }
  if (result.scores.fluency !== null) {
    valid = valid && work.fluency.planned === work.summary_sentences;
  }
  if (result.scores.coherence !== null) {
    valid = valid && work.coherence.planned === 1;
  }
  if (result.scores.relevance !== null) {
    valid = valid && work.relevance.planned === 1;
  }
  return valid;
}
