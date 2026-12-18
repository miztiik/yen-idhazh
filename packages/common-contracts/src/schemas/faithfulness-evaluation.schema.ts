/** Which strict 2026-12-17 contracts and schemas describe standalone faithfulness evaluation? */
import { z } from "zod";
import { ModelRepositorySchema } from "./faithfulness-settings.schema";

export const EVALUATE_VERSION = "2026-12-17";
export const LEASE_HEADER = "x-idhazh-faithfulness-lease";
export const EVALUATE_ROUTE_PREFIX = `/api/${EVALUATE_VERSION}`;
export const EVALUATE_FAITHFULNESS_PATH = `${EVALUATE_ROUTE_PREFIX}/evaluate-faithfulness`;
export const FAITHFULNESS_HEALTH_PATH = `${EVALUATE_ROUTE_PREFIX}/get-faithfulness-health`;
export const FAITHFULNESS_SCHEMA_PATH = `${EVALUATE_ROUTE_PREFIX}/get-faithfulness-schema`;

const evaluationMeta = {
  version: EVALUATE_VERSION,
  readCompatibility: "current_only; native routes and callers evolve together",
  changelog: [
    {
      version: EVALUATE_VERSION,
      change: "Declare standalone document-level faithfulness evaluation, health, and binding contracts.",
    },
  ],
};

const PositiveInt = z.int().positive();
const NonnegativeInt = z.int().nonnegative();
const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);
const CommitShaSchema = z.string().regex(/^[0-9a-f]{40}$/);
const RuntimeVersionSchema = z.string().regex(/^[0-9][0-9A-Za-z.+_-]{0,63}$/);
const TokenizersVersionSchema = z.string().regex(/^1\.[0-9][0-9A-Za-z.+_-]{0,61}$/);

export const Uuid4Schema = z.string().regex(
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/,
);

export const NonblankUtf8Schema = z.string().refine(
  value => !/[\uD800-\uDFFF]/u.test(value) && /\S/u.test(value),
  "Text must be valid nonblank UTF-8",
);

export const ScoreSchema = z.number().finite().min(0).max(1);
export const DeltaSchema = z.number().finite().min(-1).max(1);
export const MillisecondsSchema = z.number().finite().nonnegative();

export const EvaluateFaithfulnessRequestSchema = z.strictObject({
  source_text: NonblankUtf8Schema,
  summary_text: NonblankUtf8Schema,
  full_source_text: NonblankUtf8Schema.optional(),
  hhem_full: z.boolean().optional(),
  include_window_details: z.boolean().optional(),
  chunk_words: PositiveInt.optional(),
  chunk_overlap_words: NonnegativeInt.optional(),
  request_id: Uuid4Schema.optional(),
  correlation_id: Uuid4Schema.optional(),
}).meta(evaluationMeta);
export type EvaluateFaithfulnessRequest = z.infer<typeof EvaluateFaithfulnessRequestSchema>;

const REQUEST_FIELD_SET = new Set<string>(Object.keys(EvaluateFaithfulnessRequestSchema.shape));

export const EffectiveFaithfulnessSettingsSchema = z.strictObject({
  chunk_words: PositiveInt,
  chunk_overlap_words: NonnegativeInt,
  hhem_full: z.boolean(),
  include_window_details: z.boolean(),
}).refine(value => value.chunk_overlap_words < value.chunk_words, {
  path: ["chunk_overlap_words"],
  message: "chunk_overlap_words must be smaller than chunk_words",
}).meta(evaluationMeta);
export type EffectiveFaithfulnessSettings = z.infer<typeof EffectiveFaithfulnessSettingsSchema>;

export const FaithfulnessModelIdentitySchema = z.strictObject({
  checkpoint: ModelRepositorySchema,
  conversion: ModelRepositorySchema,
  foundation: ModelRepositorySchema,
  revision: CommitShaSchema,
  weights_sha256: Sha256Schema,
  graph_sha256: Sha256Schema,
  tokenizer_sha256: Sha256Schema,
  runtime_versions: z.strictObject({
    bun: RuntimeVersionSchema,
    onnxruntime: RuntimeVersionSchema,
    tokenizers: TokenizersVersionSchema,
  }),
}).meta(evaluationMeta);
export type FaithfulnessModelIdentity = z.infer<typeof FaithfulnessModelIdentitySchema>;

export const WindowCountsSchema = z.strictObject({
  planned: PositiveInt,
  scored: NonnegativeInt,
}).refine(value => value.scored <= value.planned, {
  path: ["scored"],
  message: "scored must not exceed planned",
});
export type WindowCounts = z.infer<typeof WindowCountsSchema>;

export const EvaluationWindowsSchema = z.strictObject({
  primary: WindowCountsSchema.nullable(),
  full: WindowCountsSchema.nullable(),
  full_reused_primary: z.boolean(),
});
export type EvaluationWindows = z.infer<typeof EvaluationWindowsSchema>;

export const WindowDetailSchema = z.strictObject({
  index: NonnegativeInt,
  start_word: NonnegativeInt,
  end_word: PositiveInt,
  score: ScoreSchema,
}).refine(value => value.end_word > value.start_word, {
  path: ["end_word"],
  message: "end_word must be greater than start_word",
});
export type WindowDetail = z.infer<typeof WindowDetailSchema>;

function hasOrderedWindows(windows: readonly WindowDetail[]): boolean {
  for (let i = 0; i < windows.length; i += 1) {
    const current = windows[i]!;
    if (current.index !== i) return false;
    if (i > 0 && current.start_word <= windows[i - 1]!.start_word) return false;
  }
  return true;
}

export const WindowDetailsSchema = z.strictObject({
  primary: z.array(WindowDetailSchema).refine(
    hasOrderedWindows,
    "Window indices must be consecutive from zero with strictly increasing starts",
  ),
  full: z.array(WindowDetailSchema).refine(
    hasOrderedWindows,
    "Window indices must be consecutive from zero with strictly increasing starts",
  ).nullable(),
});
export type WindowDetails = z.infer<typeof WindowDetailsSchema>;

export const EvaluationTimingsSchema = z.strictObject({
  queue_wait: MillisecondsSchema.nullable(),
  primary_scoring: MillisecondsSchema.nullable(),
  full_scoring: MillisecondsSchema.nullable(),
  total: MillisecondsSchema.nullable(),
});
export type EvaluationTimings = z.infer<typeof EvaluationTimingsSchema>;

export const FAITHFULNESS_ERROR_POLICIES = {
  INVALID_JSON: { httpStatus: 400, message: "The request body is not valid JSON." },
  INVALID_REQUEST: { httpStatus: 400, message: "The request does not match the evaluation contract." },
  INPUT_TIMEOUT: { httpStatus: 408, message: "The request body was not received before its deadline." },
  BODY_TOO_LARGE: { httpStatus: 413, message: "The request body exceeds the configured byte limit." },
  UNSUPPORTED_MEDIA: { httpStatus: 415, message: "The request requires unencoded UTF-8 JSON." },
  ORIGIN_FORBIDDEN: { httpStatus: 403, message: "Browser-origin requests are not accepted." },
  HOST_FORBIDDEN: { httpStatus: 403, message: "The request host is not accepted." },
  LEASE_FORBIDDEN: { httpStatus: 403, message: "The request lease is missing or invalid." },
  WINDOW_LIMIT_EXCEEDED: { httpStatus: 400, message: "The comparison exceeds the configured window limit." },
  QUEUE_FULL: { httpStatus: 429, message: "The waiting queue has no available reservation." },
  QUEUE_TIMEOUT: { httpStatus: 503, message: "The request expired while waiting for evaluation." },
  SERVICE_STOPPED: { httpStatus: 503, message: "The evaluation service is stopping." },
  WORKER_NOT_READY: { httpStatus: 503, message: "The scoring process is not ready." },
  MODEL_LOAD_FAILED: { httpStatus: 500, message: "The scoring model could not be loaded." },
  MODEL_IDENTITY_CHANGED: { httpStatus: 500, message: "The loaded model identity changed." },
  MODEL_SCORING_FAILED: { httpStatus: 500, message: "The scoring model could not finish the window." },
  INVALID_MODEL_OUTPUT: { httpStatus: 500, message: "The scoring model returned an invalid score." },
  EVALUATION_TIMEOUT: { httpStatus: 504, message: "The evaluation exceeded its configured deadline." },
  CLIENT_DISCONNECTED: { httpStatus: null, message: "The caller disconnected before delivery." },
  INTERNAL_ERROR: { httpStatus: 500, message: "The evaluation could not be completed." },
} as const;

export type FaithfulnessErrorCode = keyof typeof FAITHFULNESS_ERROR_POLICIES;

export const FaithfulnessErrorCodeSchema = z.enum([
  "INVALID_JSON",
  "INVALID_REQUEST",
  "INPUT_TIMEOUT",
  "BODY_TOO_LARGE",
  "UNSUPPORTED_MEDIA",
  "ORIGIN_FORBIDDEN",
  "HOST_FORBIDDEN",
  "LEASE_FORBIDDEN",
  "WINDOW_LIMIT_EXCEEDED",
  "QUEUE_FULL",
  "QUEUE_TIMEOUT",
  "SERVICE_STOPPED",
  "WORKER_NOT_READY",
  "MODEL_LOAD_FAILED",
  "MODEL_IDENTITY_CHANGED",
  "MODEL_SCORING_FAILED",
  "INVALID_MODEL_OUTPUT",
  "EVALUATION_TIMEOUT",
  "CLIENT_DISCONNECTED",
  "INTERNAL_ERROR",
]);

export const FaithfulnessPhaseSchema = z.enum([
  "service",
  "request",
  "queue",
  "primary",
  "full",
]);
export type FaithfulnessPhase = z.infer<typeof FaithfulnessPhaseSchema>;

export const FaithfulnessErrorFieldSchema = z.enum([
  "source_text",
  "summary_text",
  "full_source_text",
  "hhem_full",
  "include_window_details",
  "chunk_words",
  "chunk_overlap_words",
  "request_id",
  "correlation_id",
  "score",
  "window_index",
  "start_word",
  "end_word",
]);
export type FaithfulnessErrorField = z.infer<typeof FaithfulnessErrorFieldSchema>;

export const ErrorDetailSchema = z.strictObject({
  code: FaithfulnessErrorCodeSchema,
  phase: FaithfulnessPhaseSchema,
  field: FaithfulnessErrorFieldSchema.nullable(),
  window_index: NonnegativeInt.nullable(),
  message: z.string(),
}).refine(value => value.message === FAITHFULNESS_ERROR_POLICIES[value.code].message, {
  path: ["message"],
  message: "message must match the declared error policy",
}).meta(evaluationMeta);
export type ErrorDetail = z.infer<typeof ErrorDetailSchema>;

export function createErrorDetail(
  code: FaithfulnessErrorCode,
  phase: FaithfulnessPhase,
  options?: { field?: FaithfulnessErrorField | null; windowIndex?: number | null },
): ErrorDetail {
  return {
    code,
    phase,
    field: options?.field ?? null,
    window_index: options?.windowIndex ?? null,
    message: FAITHFULNESS_ERROR_POLICIES[code].message,
  };
}

export function projectRequestValidationError(error: z.ZodError): ErrorDetail {
  const firstPath = error.issues[0]?.path[0];
  const field = typeof firstPath === "string" && REQUEST_FIELD_SET.has(firstPath)
    ? FaithfulnessErrorFieldSchema.parse(firstPath)
    : null;
  return createErrorDetail("INVALID_REQUEST", "request", { field });
}

function detailsEqual(left: readonly WindowDetail[], right: readonly WindowDetail[]): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    const a = left[i]!;
    const b = right[i]!;
    if (
      a.index !== b.index
      || a.start_word !== b.start_word
      || a.end_word !== b.end_word
      || a.score !== b.score
    ) return false;
  }
  return true;
}

export const EvaluateFaithfulnessResultSchema = z.strictObject({
  version: z.literal(EVALUATE_VERSION),
  status: z.enum(["complete", "partial", "failed"]),
  service_instance_id: Uuid4Schema,
  pid: PositiveInt,
  execution_id: Uuid4Schema,
  request_id: Uuid4Schema.nullable(),
  correlation_id: Uuid4Schema.nullable(),
  hhem: ScoreSchema.nullable(),
  hhem_full: ScoreSchema.nullable(),
  hhem_delta: DeltaSchema.nullable(),
  effective_settings: EffectiveFaithfulnessSettingsSchema.nullable(),
  windows: EvaluationWindowsSchema,
  model: FaithfulnessModelIdentitySchema.nullable(),
  timings_ms: EvaluationTimingsSchema,
  errors: z.array(ErrorDetailSchema),
  window_details: WindowDetailsSchema.optional(),
}).superRefine((value, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: "custom", message });
  if (value.errors.some(err => err.code === "CLIENT_DISCONNECTED")) {
    fail("Client disconnect belongs only in server diagnostics");
  }
  if (value.status === "complete") {
    if (value.errors.length > 0 || value.hhem === null) {
      fail("Complete requires a primary score and no errors");
    }
    if (value.timings_ms.total === null) {
      fail("Complete requires measured total timing");
    }
  } else if (value.errors.length === 0) {
    fail("Partial and failed outcomes require errors");
  }
  if ((value.status === "failed") !== (value.hhem === null)) {
    fail("Partial preserves primary scoring; failed has no primary score");
  }
  if (
    value.hhem !== null
    && (
      value.request_id === null
      || value.correlation_id === null
      || value.model === null
      || value.timings_ms.queue_wait === null
      || value.timings_ms.primary_scoring === null
    )
  ) {
    fail("Completed primary scoring requires identities and timings");
  }
  if (value.hhem !== null && (value.windows.primary === null || value.windows.primary.scored !== value.windows.primary.planned)) {
    fail("A primary score requires every planned window to be completed");
  }
  if (value.hhem === null && value.windows.primary !== null && value.windows.primary.scored === value.windows.primary.planned) {
    fail("A fully scored primary comparison requires its completed score");
  }
  if (value.windows.primary === null && value.timings_ms.primary_scoring !== null) {
    fail("Unplanned primary scoring requires null timing");
  }
  if (value.windows.full === null && value.timings_ms.full_scoring !== null) {
    fail("Unplanned full scoring requires null timing");
  }
  if (value.windows.full !== null && value.windows.full.scored > 0 && value.hhem === null) {
    fail("Full scoring cannot start before primary completion");
  }
  const effective = value.effective_settings;
  if (effective === null) {
    if (
      value.hhem !== null
      || value.hhem_full !== null
      || value.hhem_delta !== null
      || value.window_details !== undefined
      || value.windows.primary !== null
      || value.windows.full !== null
      || value.windows.full_reused_primary
    ) {
      fail("Unresolved settings cannot report planned or completed scoring");
    }
    return;
  }
  if (!effective.hhem_full) {
    if (
      value.hhem_full !== null
      || value.hhem_delta !== null
      || value.windows.full !== null
      || value.windows.full_reused_primary
      || value.timings_ms.full_scoring !== null
    ) {
      fail("Disabled full comparison cannot report work or a score");
    }
  } else if (value.windows.full_reused_primary) {
    if (
      value.hhem === null
      || value.hhem_full !== value.hhem
      || value.windows.primary === null
      || value.windows.full === null
      || value.windows.full.planned !== value.windows.primary.planned
      || value.windows.full.scored !== 0
      || value.timings_ms.full_scoring !== null
    ) {
      fail("Full reuse requires the primary score and no additional scoring");
    }
  } else {
    if (value.hhem_full !== null && (value.windows.full === null || value.windows.full.scored !== value.windows.full.planned)) {
      fail("A full score requires every planned window to be completed");
    }
    if (value.hhem_full === null && value.windows.full !== null && value.windows.full.scored === value.windows.full.planned) {
      fail("A fully scored full comparison requires its completed score");
    }
    if (value.hhem_full !== null && value.timings_ms.full_scoring === null) {
      fail("Completed full scoring requires its measured duration");
    }
  }
  if (value.hhem_full !== null && value.hhem === null) {
    fail("Full scoring cannot complete before primary scoring");
  }
  if (value.hhem !== null && value.hhem_full !== null) {
    if (value.hhem_delta === null || Math.abs(value.hhem_delta - (value.hhem - value.hhem_full)) > Number.EPSILON) {
      fail("hhem_delta must equal hhem minus hhem_full");
    }
  } else if (value.hhem_delta !== null) {
    fail("hhem_delta must be null unless both scores completed");
  }
  if (value.status === "complete" && effective.hhem_full && value.hhem_full === null) {
    fail("Complete requires the requested full comparison");
  }
  if ((value.window_details !== undefined) !== effective.include_window_details) {
    fail("window_details must be present exactly when requested");
  }
  const details = value.window_details;
  if (details !== undefined) {
    const expectedPrimary = value.windows.primary?.scored ?? 0;
    if (details.primary.length !== expectedPrimary) {
      fail("Primary details must contain all completed primary windows");
    }
    if (value.hhem !== null && Math.max(...details.primary.map(item => item.score)) !== value.hhem) {
      fail("Primary score must match its completed window maximum");
    }
    if (value.windows.full_reused_primary) {
      if (details.full === null || !detailsEqual(details.full, details.primary)) {
        fail("Reused full details must mirror primary details");
      }
    } else if (value.windows.full === null) {
      if (details.full !== null) {
        fail("Unplanned full comparison requires null full details");
      }
    } else if (details.full === null || details.full.length !== value.windows.full.scored) {
      fail("Full details must contain all completed full windows");
    }
    if (
      value.hhem_full !== null
      && details.full !== null
      && details.full.length > 0
      && Math.max(...details.full.map(item => item.score)) !== value.hhem_full
    ) {
      fail("Full score must match its completed window maximum");
    }
  }
}).meta(evaluationMeta);
export type EvaluateFaithfulnessResult = z.infer<typeof EvaluateFaithfulnessResultSchema>;

export const FaithfulnessHealthSchema = z.strictObject({
  version: z.literal(EVALUATE_VERSION),
  service_instance_id: Uuid4Schema,
  status: z.enum(["loading", "ready", "stopping", "failed"]),
  pid: PositiveInt,
  model: FaithfulnessModelIdentitySchema.nullable(),
  queue_depth: NonnegativeInt,
  queue_capacity: PositiveInt,
  failure_code: FaithfulnessErrorCodeSchema.nullable(),
}).superRefine((value, ctx) => {
  if (value.queue_depth > value.queue_capacity) {
    ctx.addIssue({ code: "custom", message: "queue_depth must not exceed queue_capacity" });
  }
  if (value.status === "ready" && (value.model === null || value.failure_code !== null)) {
    ctx.addIssue({ code: "custom", message: "Ready health requires model identity without failure" });
  }
  if (value.status === "failed" && value.failure_code === null) {
    ctx.addIssue({ code: "custom", message: "Failed health requires a closed failure_code" });
  }
}).meta(evaluationMeta);
export type FaithfulnessHealth = z.infer<typeof FaithfulnessHealthSchema>;

export const FaithfulnessRefusalCodeSchema = z.enum([
  "HOST_FORBIDDEN",
  "ORIGIN_FORBIDDEN",
  "LEASE_FORBIDDEN",
  "METHOD_NOT_ALLOWED",
  "NOT_FOUND",
]);
export type FaithfulnessRefusalCode = z.infer<typeof FaithfulnessRefusalCodeSchema>;

export const FaithfulnessRefusalSchema = z.strictObject({
  version: z.literal(EVALUATE_VERSION),
  status: z.literal("refused"),
  code: FaithfulnessRefusalCodeSchema,
}).meta(evaluationMeta);
export type FaithfulnessRefusal = z.infer<typeof FaithfulnessRefusalSchema>;

export const FaithfulnessEvaluatorBindingSchema = z.strictObject({
  version: z.literal(EVALUATE_VERSION),
  origin: z.string()
    .regex(/^http:\/\/(?:127\.0\.0\.1|\[::1\]):[1-9]\d{0,4}$/)
    .refine(value => Number(value.slice(value.lastIndexOf(":") + 1)) <= 65535, "Invalid port"),
  service_instance_id: Uuid4Schema,
  pid: PositiveInt,
  lease: Sha256Schema,
  model: FaithfulnessModelIdentitySchema,
  request_timeout_ms: PositiveInt,
  max_request_bytes: PositiveInt,
}).meta(evaluationMeta);
export type FaithfulnessEvaluatorBinding = z.infer<typeof FaithfulnessEvaluatorBindingSchema>;

export function describeFaithfulnessSchemas() {
  const security = [{ FaithfulnessLease: [] }];
  const schema = (name: string) => ({ $ref: `#/components/schemas/${name}` });
  const content = (name: string) => ({ "application/json": { schema: schema(name) } });
  const resultError = {
    description: "Structured body-free evaluation failure or partial outcome",
    content: content("EvaluateFaithfulnessResult"),
  };
  const refusal = {
    description: "Safe native transport refusal",
    content: content("FaithfulnessRefusal"),
  };
  return {
    openapi: "3.1.0",
    info: { title: "Faithfulness scorer", version: EVALUATE_VERSION },
    paths: {
      [EVALUATE_FAITHFULNESS_PATH]: {
        post: {
          security,
          requestBody: { required: true, content: content("EvaluateFaithfulnessRequest") },
          responses: {
            200: { description: "Completed faithfulness evaluation", content: content("EvaluateFaithfulnessResult") },
            400: resultError,
            403: resultError,
            408: resultError,
            413: resultError,
            415: resultError,
            429: resultError,
            500: resultError,
            503: resultError,
            504: resultError,
          },
        },
      },
      [FAITHFULNESS_HEALTH_PATH]: {
        get: {
          security,
          responses: {
            200: { description: "Ready faithfulness scorer health", content: content("FaithfulnessHealth") },
            403: refusal,
            503: { description: "Unavailable faithfulness scorer health", content: content("FaithfulnessHealth") },
          },
        },
      },
      [FAITHFULNESS_SCHEMA_PATH]: {
        get: {
          security,
          responses: {
            200: { description: "Generated JSON Schemas and OpenAPI description" },
            403: refusal,
          },
        },
      },
    },
    components: {
      securitySchemes: {
        FaithfulnessLease: { type: "apiKey", in: "header", name: LEASE_HEADER },
      },
      schemas: {
        EvaluateFaithfulnessRequest: z.toJSONSchema(EvaluateFaithfulnessRequestSchema, { io: "input" }),
        EffectiveFaithfulnessSettings: z.toJSONSchema(EffectiveFaithfulnessSettingsSchema),
        EvaluateFaithfulnessResult: z.toJSONSchema(EvaluateFaithfulnessResultSchema),
        FaithfulnessModelIdentity: z.toJSONSchema(FaithfulnessModelIdentitySchema),
        FaithfulnessHealth: z.toJSONSchema(FaithfulnessHealthSchema),
        FaithfulnessRefusal: z.toJSONSchema(FaithfulnessRefusalSchema),
        FaithfulnessEvaluatorBinding: z.toJSONSchema(FaithfulnessEvaluatorBindingSchema),
        ErrorDetail: z.toJSONSchema(ErrorDetailSchema),
      },
    },
  };
}
