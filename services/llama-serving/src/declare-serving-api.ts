/** What can the owned llama listener accept and return? */
import { Sha256Schema, SlugSchema } from "@idhazh/common-contracts";
import { z } from "zod";

export const SERVING_API_VERSION = "2026-12-23";
export const SERVING_LEASE_HEADER = "x-idhazh-llama-serving-lease";

const Count = z.int().nonnegative();
const Positive = z.int().positive();
const Nonnegative = z.number().nonnegative();
const Probability = z.number().min(0).max(1);
const Bytes = z.array(z.int().min(0).max(255));
const LocalJsonSchema = z.record(z.string(), z.unknown()).refine(schema => {
  const pending: unknown[] = [schema];
  const visited = new WeakSet<object>();
  while (pending.length > 0) {
    const value = pending.pop();
    if (value === null || typeof value !== "object" || visited.has(value)) continue;
    visited.add(value);
    for (const [key, nested] of Object.entries(value)) {
      if (key === "$ref" || key === "$dynamicRef" || key === "$recursiveRef") {
        if (typeof nested !== "string" || !nested.startsWith("#")) return false;
      } else {
        pending.push(nested);
      }
    }
  }
  return true;
}, "Schema references must stay inside the supplied document");
const TemplateFields = {
  messages: z.array(z.strictObject({
    role: z.enum(["system", "user", "assistant"]),
    content: z.string(),
  })).min(1),
  chat_template_kwargs: z.object({ enable_thinking: z.boolean().optional() }).catchall(z.unknown()).optional(),
  add_generation_prompt: z.boolean().optional(),
};

export const ServingReadinessSchema = z.strictObject({
  model_id: SlugSchema,
  preset_sha256: Sha256Schema,
  weights_sha256: Sha256Schema,
  runtime_build: z.string().regex(/^b\d+$/u),
  context_tokens: Positive,
  slots: Positive,
  chat_template: z.string().nullable(),
});
export type ServingReadiness = z.infer<typeof ServingReadinessSchema>;

export const RenderModelTemplateRequestSchema = z.strictObject(TemplateFields);
export const RenderModelTemplateResponseSchema = z.object({ prompt: z.string().min(1) });
export type RenderModelTemplateRequest = z.infer<typeof RenderModelTemplateRequestSchema>;
export type RenderModelTemplateResponse = z.infer<typeof RenderModelTemplateResponseSchema>;

export const TokenizeModelTextRequestSchema = z.strictObject({
  content: z.string(),
  add_special: z.boolean().optional(),
  parse_special: z.boolean().optional(),
  with_pieces: z.boolean().optional(),
});
export const TokenIdsSchema = z.object({ tokens: z.array(Count) });
export const TokenPiecesSchema = z.object({
  tokens: z.array(z.object({ id: Count, piece: z.union([z.string(), Bytes]) })),
});
export type TokenizeModelTextRequest = z.infer<typeof TokenizeModelTextRequestSchema>;
export type TokenIds = z.infer<typeof TokenIdsSchema>;
export type TokenPieces = z.infer<typeof TokenPiecesSchema>;

const ResponseFormat = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("text") }),
  z.strictObject({ type: z.literal("json_object"), schema: LocalJsonSchema.optional() }),
  z.strictObject({
    type: z.literal("json_schema"),
    json_schema: z.strictObject({
      name: z.string().min(1).optional(),
      strict: z.boolean().optional(),
      schema: LocalJsonSchema,
    }),
  }),
]);

const CompletionFields = {
  ...TemplateFields,
  model: SlugSchema,
  cache_prompt: z.boolean().optional(),
  max_tokens: Positive.optional(),
  max_completion_tokens: Positive.optional(),
  n_predict: Positive.optional(),
  n: Positive.optional(),
  n_cmpl: Positive.optional(),
  stop: z.union([z.string(), z.array(z.string())]).optional(),
  temperature: Nonnegative.optional(),
  top_p: Probability.optional(),
  top_k: z.int().optional(),
  min_p: Probability.optional(),
  typical_p: Probability.optional(),
  repeat_penalty: z.number().positive().optional(),
  repeat_last_n: z.int().min(-1).optional(),
  presence_penalty: z.number().optional(),
  frequency_penalty: z.number().optional(),
  dry_multiplier: Nonnegative.optional(),
  xtc_probability: Probability.optional(),
  mirostat: z.int().min(0).max(2).optional(),
  seed: z.int().optional(),
  grammar: z.string().min(1).optional(),
  json_schema: LocalJsonSchema.optional(),
  response_format: ResponseFormat.optional(),
  reasoning_budget_tokens: Count.optional(),
  reasoning_budget_message: z.string().optional(),
  logprobs: z.boolean().optional(),
  top_logprobs: Count.optional(),
  n_probs: Count.optional(),
  post_sampling_probs: z.boolean().optional(),
};

function refuseConflictingControls(request: Record<string, unknown>, ctx: z.RefinementCtx) {
  const atMostOne = (keys: readonly string[]) => {
    if (keys.filter(key => request[key] !== undefined).length > 1) {
      ctx.addIssue({ code: "custom", path: [keys[0]!], message: `Choose only one of ${keys.join(", ")}` });
    }
  };
  atMostOne(["max_tokens", "max_completion_tokens", "n_predict"]);
  atMostOne(["n", "n_cmpl"]);
  atMostOne(["grammar", "json_schema", "response_format"]);
  atMostOne(["n_probs", "logprobs"]);
  if (request.top_logprobs !== undefined && request.logprobs !== true) {
    ctx.addIssue({ code: "custom", path: ["top_logprobs"], message: "top_logprobs requires logprobs: true" });
  }
}

export const GenerateModelCompletionRequestSchema = z.strictObject({
  ...CompletionFields,
  stream: z.literal(false).optional(),
}).superRefine(refuseConflictingControls);
export type GenerateModelCompletionRequest = z.infer<typeof GenerateModelCompletionRequestSchema>;

export const StreamModelCompletionRequestSchema = z.strictObject({
  ...CompletionFields,
  stream: z.literal(true),
  stream_options: z.strictObject({ include_usage: z.boolean() }).optional(),
}).superRefine(refuseConflictingControls).superRefine((request, ctx) => {
  // The streamed reply is put back together from text alone: one choice, no probability windows.
  if ((request.n ?? 1) !== 1 || (request.n_cmpl ?? 1) !== 1 || request.logprobs === true || request.n_probs !== undefined) {
    ctx.addIssue({ code: "custom", path: ["stream"], message: "A streamed completion takes one choice and no probabilities" });
  }
});
export type StreamModelCompletionRequest = z.infer<typeof StreamModelCompletionRequestSchema>;

const ProbabilityTokenIdentity = z.object({
  id: Count.optional(),
  token: z.string(),
  bytes: Bytes.nullish(),
});
const ProbabilityToken = z.union([
  ProbabilityTokenIdentity.extend({ logprob: z.number(), prob: Probability.optional() }),
  ProbabilityTokenIdentity.extend({ logprob: z.number().optional(), prob: Probability }),
]);
const ProbabilityPosition = z.object({
  ...ProbabilityTokenIdentity.partial().shape,
  logprob: z.number().optional(),
  prob: Probability.optional(),
  top_logprobs: z.array(ProbabilityToken).optional(),
  top_probs: z.array(ProbabilityToken).optional(),
});

// Preserve the signal that a reply is not a plain answer, never a tool payload.
const CompletionMarker = z.object({});
const CompletionUsage = z.object({
  prompt_tokens: Count.nullish(),
  completion_tokens: Count.nullish(),
  total_tokens: Count.nullish(),
  prompt_tokens_details: z.object({ cached_tokens: Count.nullish() }).nullish(),
  completion_tokens_details: z.object({ reasoning_tokens: Count.nullish() }).nullish(),
});
const CompletionTimings = z.object({
  cache_n: Count.nullish(),
  prompt_n: Count.nullish(),
  prompt_ms: Nonnegative.nullish(),
  prompt_per_token_ms: Nonnegative.nullish(),
  prompt_per_second: Nonnegative.nullish(),
  predicted_n: Count.nullish(),
  predicted_ms: Nonnegative.nullish(),
  predicted_per_token_ms: Nonnegative.nullish(),
  predicted_per_second: Nonnegative.nullish(),
});
export const GenerateModelCompletionResponseSchema = z.object({
  model: SlugSchema.optional(),
  error: CompletionMarker.nullish(),
  choices: z.array(z.object({
    index: Count.optional(),
    finish_reason: z.string().nullish(),
    message: z.object({
      role: z.literal("assistant").optional(),
      content: z.string().nullish(),
      reasoning_content: z.string().nullish(),
      refusal: z.string().nullish(),
      tool_calls: z.array(CompletionMarker).nullish(),
      function_call: CompletionMarker.nullish(),
    }),
    logprobs: z.object({ content: z.array(ProbabilityPosition).nullable() }).nullish(),
  })).min(1),
  usage: CompletionUsage.nullish(),
  timings: CompletionTimings.nullish(),
  completion_probabilities: z.array(ProbabilityPosition).optional(),
  id_slot: Count.nullish(),
  tokens_cached: Count.nullish(),
});
export type GenerateModelCompletionResponse = z.infer<typeof GenerateModelCompletionResponseSchema>;

/** One `data:` event of a streamed completion. */
export const ModelCompletionChunkSchema = z.object({
  model: SlugSchema.optional(),
  choices: z.array(z.object({
    index: Count.optional(),
    finish_reason: z.string().nullish(),
    delta: z.object({
      role: z.literal("assistant").optional(),
      content: z.string().nullish(),
      reasoning_content: z.string().nullish(),
      refusal: z.string().nullish(),
      tool_calls: z.array(CompletionMarker).nullish(),
      function_call: CompletionMarker.nullish(),
    }),
  })).max(1),
  usage: CompletionUsage.nullish(),
  timings: CompletionTimings.nullish(),
});
export type ModelCompletionChunk = z.infer<typeof ModelCompletionChunkSchema>;
export const STREAM_END = "[DONE]";

export const ReadModelSlotsResponseSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("idle") }),
  z.strictObject({
    state: z.literal("processing"),
    task_id: Count,
    prompt_tokens_processed: Count,
    tokens_decoded: Count,
  }),
]).nullable();
export type ReadModelSlotsResponse = z.infer<typeof ReadModelSlotsResponseSchema>;

export const SERVING_FAILURE_STATUS = {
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
export const ServingFailureCodeSchema = z.enum(Object.keys(SERVING_FAILURE_STATUS) as (keyof typeof SERVING_FAILURE_STATUS)[]);
export const ServingFailureSchema = z.discriminatedUnion("code", [
  z.strictObject({
    code: z.literal("CONTEXT_EXCEEDED"), prompt_tokens: Count.nullable(), context_tokens: Positive.nullable(),
  }),
  z.strictObject({
    code: ServingFailureCodeSchema.exclude(["CONTEXT_EXCEEDED"]), prompt_tokens: z.null(), context_tokens: z.null(),
  }),
]);
export type ServingFailure = z.infer<typeof ServingFailureSchema>;
/** The event that ends a stream that failed after its first event. */
export const ServingStreamFailureSchema = z.strictObject({ failure: ServingFailureSchema });

export class ServingApiError extends Error {
  readonly status: (typeof SERVING_FAILURE_STATUS)[ServingFailure["code"]];

  constructor(
    readonly code: ServingFailure["code"],
    readonly prompt_tokens: number | null = null,
    readonly context_tokens: number | null = null,
  ) {
    super(code);
    this.name = "ServingApiError";
    this.status = SERVING_FAILURE_STATUS[code];
  }
}

export function checkServingRequest<T>(schema: z.ZodType<T>, body: unknown): T {
  if (!schema.safeParse(body).success) throw new ServingApiError("INVALID_REQUEST");
  // Requests contain no coercions or defaults. Retain the admitted controls, including their order.
  return body as T;
}

export function readServingResult<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ServingApiError("BAD_REPLY");
  return parsed.data;
}

export const SERVING_ROUTES = {
  readiness: { name: "get-model-readiness", method: "GET", response: ServingReadinessSchema },
  render: {
    name: "render-model-template", method: "POST",
    request: RenderModelTemplateRequestSchema, response: RenderModelTemplateResponseSchema,
  },
  tokenize: {
    name: "tokenize-model-text", method: "POST",
    request: TokenizeModelTextRequestSchema, response: z.union([TokenIdsSchema, TokenPiecesSchema]),
  },
  complete: {
    name: "generate-model-completion", method: "POST",
    request: GenerateModelCompletionRequestSchema, response: GenerateModelCompletionResponseSchema,
  },
  stream: {
    name: "stream-model-completion", method: "POST",
    request: StreamModelCompletionRequestSchema, response: ModelCompletionChunkSchema, media: "text/event-stream",
  },
  slots: { name: "read-model-slots", method: "GET", response: ReadModelSlotsResponseSchema },
  schema: { name: "get-llama-serving-schema", method: "GET" },
} as const;
type ServingRoute = keyof typeof SERVING_ROUTES;
export type ServingOperation = (typeof SERVING_ROUTES)[ServingRoute]["name"];
export const servingPath = (operation: ServingRoute) => `/api/${SERVING_API_VERSION}/${SERVING_ROUTES[operation].name}`;

export function describeServingSchemas() {
  const failure = { description: "Safe serving failure", content: {
    "application/json": { schema: { $ref: "#/components/schemas/ServingFailure" } },
  } };
  const errors = Object.fromEntries([...new Set(Object.values(SERVING_FAILURE_STATUS))].map(status => [status, failure]));
  const paths = Object.fromEntries((Object.keys(SERVING_ROUTES) as ServingRoute[]).map(key => {
    const route = SERVING_ROUTES[key];
    return [servingPath(key), { [route.method.toLowerCase()]: {
      operationId: route.name,
      security: [{ ServingLease: [] }],
      ...("request" in route ? { requestBody: {
        required: true,
        content: { "application/json": { schema: z.toJSONSchema(route.request, { io: "input" }) } },
      } } : {}),
      responses: {
        200: {
          description: "Serving result",
          ...("response" in route ? {
            content: { ["media" in route ? route.media : "application/json"]: { schema: z.toJSONSchema(route.response) } },
          } : {}),
        },
        ...errors,
      },
    } }];
  }));
  return {
    openapi: "3.1.0",
    info: { title: "Job-local llama serving", version: SERVING_API_VERSION },
    paths,
    components: {
      securitySchemes: { ServingLease: { type: "apiKey", in: "header", name: SERVING_LEASE_HEADER } },
      schemas: { ServingFailure: z.toJSONSchema(ServingFailureSchema) },
    },
  };
}
