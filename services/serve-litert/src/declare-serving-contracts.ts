/** What may the LiteRT server accept and return, and which settings shape it? */
import { Sha256Schema, SlugSchema } from "@idhazh/common-contracts";
import { z } from "zod";

export const LITERT_API_VERSION = "2026-12-25";
export const LITERT_SETTINGS_VERSION = "2026-12-25";
export const LITERT_PRESET_VERSION = "2026-12-24";
export const LITERT_CHANGELOG = [{
  version: "2026-12-25",
  change: "Rename to serve-litert with route get-litert-schema; settings name a runtime release.",
  why: "Name the service for its runtime, which TypeScript now loads without Python.",
}, {
  version: "2026-12-24",
  change: "Add the small-model settings, preset and completion contracts.",
  why: "Serve one small model behind llama-serving-shaped requests and replies.",
}] as const;

const Count = z.int().nonnegative();
const Positive = z.int().positive();
const Nonnegative = z.number().nonnegative();
const Port = z.int().min(1).max(65_535);

export const ServingSettingsSchema = z.strictObject({
  version: z.literal(LITERT_SETTINGS_VERSION),
  hostname: z.literal("127.0.0.1"),
  port: Port,
  runtime: z.strictObject({
    releases_url: z.url({ protocol: /^https$/u }).describe("Newest first; the first release with the zip is used."),
    download_url: z.url({ protocol: /^https$/u }).describe("Releases' download base; the tag and zip name follow it."),
    asset_prefix: z.string().regex(/^[A-Za-z0-9][\w-]*$/).describe("Start of the zip that holds the library."),
    library: z.string().regex(/^(?:[\w-]+\/)*[\w-]+\.so$/).describe("The library's path inside that zip."),
  }),
  startup_timeout_seconds: Positive,
  request_timeout_seconds: Positive,
  max_request_bytes: Positive,
  max_reply_bytes: Positive,
});
export type ServingSettings = z.infer<typeof ServingSettingsSchema>;

export const ModelPresetSchema = z.strictObject({
  version: z.literal(LITERT_PRESET_VERSION),
  small_model: z.strictObject({
    id: SlugSchema,
    runtime: z.literal("litert-lm"),
    repo: z.string().regex(/^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*$/),
    file: z.string().regex(/^[A-Za-z0-9][\w.-]*\.litertlm$/),
    context_tokens: Positive,
    cpu_threads: Positive,
  }),
});
export type SmallModel = z.infer<typeof ModelPresetSchema>["small_model"];

// Field names follow llama-serving, so a caller can move between the two. Any other control is refused.
export const CompletionRequestSchema = z.strictObject({
  model: SlugSchema,
  messages: z.array(z.strictObject({ role: z.enum(["system", "user", "assistant"]), content: z.string() })).min(1),
  max_tokens: Positive,
  temperature: Nonnegative.optional(),
  top_p: z.number().min(0).max(1).optional(),
  top_k: Positive.optional(),
  seed: z.int().optional(),
  response_format: z.strictObject({
    type: z.literal("json_schema"),
    json_schema: z.strictObject({
      name: z.string().min(1).optional(),
      strict: z.boolean().optional(),
      schema: z.record(z.string(), z.unknown()),
    }),
  }).optional(),
}).refine(
  // Without top_k the runtime picks the likeliest token and drops the other sampling controls.
  request => request.top_k !== undefined
    || (request.top_p === undefined && request.seed === undefined && !request.temperature),
  "Sampling controls need top_k",
);
export type CompletionRequest = z.infer<typeof CompletionRequestSchema>;

export const CompletionResponseSchema = z.strictObject({
  model: SlugSchema,
  choices: z.tuple([z.strictObject({
    index: z.literal(0),
    finish_reason: z.enum(["stop", "length"]),
    message: z.strictObject({ role: z.literal("assistant"), content: z.string() }),
  })]),
  usage: z.strictObject({ prompt_tokens: Count, completion_tokens: Count, total_tokens: Count }),
  timings: z.strictObject({
    prompt_n: Count,
    prompt_ms: Nonnegative.describe("Request to first text: conversation setup and prefill."),
    prompt_per_second: Nonnegative.nullable(),
    predicted_n: Count,
    predicted_ms: Nonnegative.describe("First text to last text."),
    predicted_per_second: Nonnegative.nullable(),
  }),
});
export type CompletionResponse = z.infer<typeof CompletionResponseSchema>;

export const ReadinessSchema = z.strictObject({
  model_id: SlugSchema,
  runtime: z.literal("litert-lm"),
  runtime_version: z.string().min(1),
  weights_sha256: Sha256Schema,
  weights_bytes: Positive,
  context_tokens: Positive,
  cpu_threads: Positive,
  load_ms: Nonnegative.describe("Engine start and a first one-token reply."),
});
export type Readiness = z.infer<typeof ReadinessSchema>;

export const FAILURE_STATUS = {
  INVALID_REQUEST: 400,
  CONTEXT_EXCEEDED: 400,
  NOT_OWNED: 403,
  REQUEST_TOO_LARGE: 413,
  MODEL_REFUSED: 422,
  BAD_REPLY: 502,
  MODEL_UNREACHABLE: 502,
  NOT_READY: 503,
  MODEL_TIMED_OUT: 504,
} as const;
export type FailureCode = keyof typeof FAILURE_STATUS;

export const FailureSchema = z.strictObject({
  code: z.enum(Object.keys(FAILURE_STATUS) as [FailureCode, ...FailureCode[]]),
  prompt_tokens: z.null(),
  context_tokens: z.null(),
});

export class ServingError extends Error {
  readonly status: (typeof FAILURE_STATUS)[FailureCode];

  constructor(readonly code: FailureCode) {
    super(code);
    this.name = "ServingError";
    this.status = FAILURE_STATUS[code];
  }
}

const path = (operation: string) => `/api/${LITERT_API_VERSION}/${operation}`;
export const ROUTES = {
  readiness: path("get-model-readiness"),
  complete: path("generate-model-completion"),
  schema: path("get-litert-schema"),
} as const;
