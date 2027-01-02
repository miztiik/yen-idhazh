/** What may the ONNX model server accept and return, and which settings shape it? */
import { Sha256Schema } from "@idhazh/common-contracts";
import { OnnxModelIdSchema, OnnxRepoSchema } from "@idhazh/common-contracts/config-files/onnx-model";
import { FailureSchema } from "@idhazh/serve-model-completions/failures";
import { z } from "zod";

export const ONNX_API_VERSION = "2026-12-30";
export const ONNX_SETTINGS_VERSION = "2026-12-31";
export const ONNX_CHANGELOG = [{
  version: "2026-12-31",
  change: "Settings add int8_math.",
  why: "Without it ONNX Runtime runs 4-bit weights in 32-bit float math, 1.3 to 2 times slower for Gemma 4 E4B.",
}, {
  version: "2026-12-30",
  change: "Add the ONNX server's settings, requests, replies and readiness.",
  why: "Serve ONNX chat models behind llama-serving-shaped requests and replies.",
}] as const;
export const ONNX_LEASE_HEADER = "x-idhazh-onnx-serving-lease";

const Count = z.int().nonnegative();
const Positive = z.int().positive();
const Nonnegative = z.number().nonnegative();

export const ServingSettingsSchema = z.strictObject({
  version: z.literal(ONNX_SETTINGS_VERSION),
  listener: z.strictObject({ hostname: z.literal("127.0.0.1"), port: z.int().min(1).max(65_535) }),
  default_model: OnnxModelIdSchema,
  models: z.array(OnnxModelIdSchema).min(1).describe("The config/models/onnx builds this server offers."),
  int8_math: z.boolean().describe(
    "4-bit weights multiply activations rounded to 8 bits: faster, and answers can differ slightly. Off, 32-bit float."),
  startup_timeout_seconds: Positive.describe("Download, load and first reply."),
  request_timeout_seconds: Positive,
  max_request_bytes: Positive,
  max_reply_bytes: Positive,
}).refine(settings => settings.models.includes(settings.default_model), {
  path: ["default_model"], message: "default_model is one of models",
});
export type ServingSettings = z.infer<typeof ServingSettingsSchema>;

const Messages = z.array(z.strictObject({ role: z.enum(["system", "user", "assistant"]), content: z.string() })).min(1);
const TemplateValues = z.object({ enable_thinking: z.boolean().optional() })
  .catchall(z.union([z.string(), z.number(), z.boolean()]));

// Field names follow llama-serving, so a caller can move between the two. Any other control is refused.
export const CompletionRequestSchema = z.strictObject({
  model: OnnxModelIdSchema,
  messages: Messages,
  max_tokens: Positive.describe("Reasoning and answer together."),
  temperature: Nonnegative.optional().describe("Left out or zero, the likeliest token is taken."),
  top_p: z.number().min(0).max(1).optional(),
  top_k: Positive.optional(),
  seed: z.int().optional(),
  chat_template_kwargs: TemplateValues.optional().describe("enable_thinking defaults to on for a model that reasons."),
  reasoning_budget_tokens: Positive.optional().describe("Left out, the model file's reasoning.tokens."),
  response_format: z.strictObject({
    type: z.literal("json_schema"),
    json_schema: z.strictObject({
      name: z.string().min(1).optional(),
      strict: z.boolean().optional(),
      schema: z.record(z.string(), z.json()),
    }),
  }).optional(),
  stream: z.literal(false).optional(),
}).refine(
  request => (request.temperature ?? 0) > 0
    || (request.top_p === undefined && request.top_k === undefined && request.seed === undefined),
  "top_p, top_k and seed need a temperature above 0",
);
export type CompletionRequest = z.infer<typeof CompletionRequestSchema>;

export const CompletionResponseSchema = z.strictObject({
  model: OnnxModelIdSchema,
  choices: z.tuple([z.strictObject({
    index: z.literal(0),
    finish_reason: z.enum(["stop", "length"]),
    message: z.strictObject({
      role: z.literal("assistant"), content: z.string(), reasoning_content: z.string().nullable(),
    }),
  })]),
  usage: z.strictObject({
    prompt_tokens: Count, completion_tokens: Count, total_tokens: Count,
    completion_tokens_details: z.strictObject({ reasoning_tokens: Count }),
  }),
  timings: z.strictObject({
    prompt_n: Count,
    prompt_ms: Nonnegative.describe("Request to first token."),
    prompt_per_second: Nonnegative.nullable(),
    predicted_n: Count,
    predicted_ms: Nonnegative.describe("First token to last token."),
    predicted_per_second: Nonnegative.nullable(),
  }),
});
export type CompletionResponse = z.infer<typeof CompletionResponseSchema>;

export const RenderRequestSchema = z.strictObject({
  messages: Messages,
  chat_template_kwargs: TemplateValues.optional(),
  add_generation_prompt: z.boolean().optional(),
});
export type RenderRequest = z.infer<typeof RenderRequestSchema>;
export const RenderResponseSchema = z.strictObject({ prompt: z.string().min(1) });

export const TokenizeRequestSchema = z.strictObject({
  content: z.string(),
  add_special: z.boolean().optional(),
  parse_special: z.literal(true).optional().describe("Special tokens written in the text are always read as such."),
});
export type TokenizeRequest = z.infer<typeof TokenizeRequestSchema>;
export const TokenizeResponseSchema = z.strictObject({ tokens: z.array(Count) });

export const WeightFileSchema = z.strictObject({ path: z.string().min(1), bytes: Positive, sha256: Sha256Schema });

export const ReadinessSchema = z.strictObject({
  model_id: OnnxModelIdSchema,
  runtime: z.literal("transformers-js"),
  runtime_versions: z.strictObject({ transformers_js: z.string().min(1), onnxruntime_node: z.string().min(1) }),
  repo: OnnxRepoSchema,
  revision: z.string().regex(/^[a-f0-9]{40}$/).describe("The repository commit the files came from."),
  files: z.array(WeightFileSchema).min(1),
  context_tokens: Positive,
  cpu_threads: Positive,
  load_ms: Nonnegative.describe("Engine start and a first one-token reply."),
});
export type Readiness = z.infer<typeof ReadinessSchema>;

/** Event data; neither carries a prompt, an article or a reply. */
export const ModelLoadedEventSchema = z.strictObject({
  version: z.literal(ONNX_API_VERSION),
  model: OnnxModelIdSchema,
  revision: ReadinessSchema.shape.revision,
  files: ReadinessSchema.shape.files,
});
export const CompletionEventSchema = z.strictObject({
  version: z.literal(ONNX_API_VERSION),
  model: OnnxModelIdSchema,
  finish_reason: z.enum(["stop", "length"]),
  usage: CompletionResponseSchema.shape.usage,
  timings: CompletionResponseSchema.shape.timings,
});

const path = (operation: string) => `/api/${ONNX_API_VERSION}/${operation}`;
export const ROUTES = {
  readiness: path("get-model-readiness"),
  render: path("render-model-template"),
  tokenize: path("tokenize-model-text"),
  complete: path("generate-model-completion"),
  schema: path("get-onnx-schema"),
} as const;

export function describeSchemas() {
  return {
    version: ONNX_API_VERSION,
    completion: { request: z.toJSONSchema(CompletionRequestSchema), response: z.toJSONSchema(CompletionResponseSchema) },
    render: { request: z.toJSONSchema(RenderRequestSchema), response: z.toJSONSchema(RenderResponseSchema) },
    tokenize: { request: z.toJSONSchema(TokenizeRequestSchema), response: z.toJSONSchema(TokenizeResponseSchema) },
    readiness: z.toJSONSchema(ReadinessSchema),
    failure: z.toJSONSchema(FailureSchema),
  };
}
