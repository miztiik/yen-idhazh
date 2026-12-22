/** Which native search-encoder payloads, limits and connection controls can cross an owned boundary? */
import { z } from "zod";
import { EncoderErrorCodeSchema, EncoderWorkSchema, TextSkipCodeSchema } from "./declare-encoder-contracts";

export const SEARCH_VERSION = "2026-12-17" as const;
export const SEARCH_GROUP = "search-encoder" as const;
export const SEARCH_BINDING_VARIABLE = "IDHAZH_SEARCH_ENCODER_BINDING" as const;
export const SEARCH_LEASE_HEADER = "x-idhazh-search-encoder-lease" as const;
const route = `/api/${SEARCH_VERSION}`;
export const SEARCH_ENCODE_PATH = `${route}/encode-search-texts`;
export const SEARCH_HEALTH_PATH = `${route}/get-search-encoder-health`;
export const SEARCH_SCHEMA_PATH = `${route}/get-search-encoder-schema`;

// The committed MiniLM's own vector width, pooling and normalisation: the arithmetic every published vector was written with.
export const SEARCH_DIMENSIONS = 384 as const;
export const SEARCH_POOLING = "attention-mask-mean" as const;
export const SEARCH_NORMALIZATION = "l2" as const;
// [CLS], one token and [SEP]: a smaller cap cannot hold a sentence.
export const SEARCH_MIN_TOKENS = 3 as const;
export const MODEL_METADATA_FILENAME = "config.json";

const meta = {
  version: SEARCH_VERSION,
  readCompatibility: "current_only; native routes and readers change together",
  changelog: [{ version: SEARCH_VERSION, change: "Declare the search encoder's bounded vectors and connection controls." }],
};
const positive = z.int().positive();
const count = z.int().nonnegative();
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const runtimeVersion = z.string().regex(/^[0-9][0-9A-Za-z.+_-]{0,63}$/);
const version = z.literal(SEARCH_VERSION);
const tokenCap = positive.min(SEARCH_MIN_TOKENS);
// The same segment grammar as the Python contract: no empty, dot-only, absolute or backslash segments.
const relativePath = z.string().refine(
  path => path.split("/").every(part => /^[A-Za-z0-9._-]+$/.test(part) && /[A-Za-z0-9_-]/.test(part)),
  "Must be a relative POSIX path",
);
const digestMap = z.record(relativePath, sha256).refine(digests => Object.keys(digests).length > 0, "Must name a file");
const modelFields = {
  dimensions: z.literal(SEARCH_DIMENSIONS),
  pooling: z.literal(SEARCH_POOLING),
  normalization: z.literal(SEARCH_NORMALIZATION),
};
export const GraphOptimizationLevelSchema = z.enum(["disabled", "basic", "extended", "layout", "all"]);

export const SearchSettingsSchema = z.strictObject({
  version,
  changelog: z.array(z.strictObject({ version: z.iso.date(), change: z.string().min(1) }))
    .min(1).max(5).refine(entries =>
      entries[0]?.version === SEARCH_VERSION && entries.every((entry, index) =>
        index === 0 || entry.version < entries[index - 1]!.version)),
  max_texts: positive, max_text_chars: positive, max_queued_requests: count,
  request_timeout_ms: positive, max_body_bytes: positive, max_response_bytes: positive,
  lease_bytes: positive.min(16),
  graph_optimization_level: GraphOptimizationLevelSchema,
  logging: z.strictObject({ level: z.enum(["DEBUG", "INFO", "WARNING", "ERROR"]) }),
}).refine(settings => settings.max_text_chars <= settings.max_body_bytes,
  "One full text must fit the request body").meta(meta);
export type SearchSettings = z.infer<typeof SearchSettingsSchema>;

function sameDigests(left: Record<string, string>, right: Record<string, string>) {
  return Object.keys(left).length === Object.keys(right).length
    && Object.entries(left).every(([name, digest]) => right[name] === digest);
}

// A read projection of the Python-owned config/idhazh.json: only the fields the process uses.
export const SearchModelConfigSchema = z.looseObject({
  assist: z.looseObject({ model_digests: digestMap }),
  classification_encoding: z.looseObject({
    model_id: slug, asset_directory: relativePath, model_file: relativePath, tokenizer_file: relativePath,
    ...modelFields, model_digests: digestMap,
  }),
}).superRefine((config, context) => {
  const encoding = config.classification_encoding;
  if (!sameDigests(config.assist.model_digests, encoding.model_digests)) context.addIssue({
    code: "custom", path: ["assist", "model_digests"],
    message: "The browser and classification digest maps must name the same files and digests",
  });
  for (const file of [encoding.model_file, encoding.tokenizer_file, MODEL_METADATA_FILENAME]) {
    if (!(file in encoding.model_digests)) context.addIssue({
      code: "custom", path: ["classification_encoding", "model_digests"], message: `Must name ${file}`,
    });
  }
});
export type SearchModelConfig = z.infer<typeof SearchModelConfigSchema>;

// A read projection of the model's own config.json: the ceiling of a request's cap and the width its vectors must have.
export const SearchModelMetadataSchema = z.looseObject({
  max_position_embeddings: positive,
  hidden_size: z.literal(SEARCH_DIMENSIONS),
});
export type SearchModelMetadata = z.infer<typeof SearchModelMetadataSchema>;

export const SearchIdentitySchema = z.strictObject({
  model_id: slug, ...modelFields, weights_sha256: sha256,
  graph_optimization_level: GraphOptimizationLevelSchema,
  runtime_versions: z.strictObject({ bun: runtimeVersion, transformers_js: runtimeVersion, onnxruntime_node: runtimeVersion }),
}).meta(meta);
export type SearchIdentity = z.infer<typeof SearchIdentitySchema>;

export const SearchLimitsSchema = z.strictObject({
  max_texts: positive, max_tokens: tokenCap, request_timeout_ms: positive, max_response_bytes: positive,
});
export type SearchLimits = z.infer<typeof SearchLimitsSchema>;
export const SearchBindingSchema = z.strictObject({
  version, lease: z.string().regex(/^(?:[0-9a-f]{2}){16,}$/), encoder: SearchIdentitySchema, limits: SearchLimitsSchema,
}).meta(meta);
export type SearchBinding = z.infer<typeof SearchBindingSchema>;

export const SearchTextsRequestSchema = z.strictObject({
  texts: z.array(z.string().refine(text => !/[\uD800-\uDFFF]/u.test(text), "Must be valid UTF-8")).min(1),
  max_tokens: tokenCap,
}).meta(meta);
export function boundedSearchRequest(limits: Pick<SearchLimits, "max_texts" | "max_tokens">) {
  return SearchTextsRequestSchema.extend({
    texts: SearchTextsRequestSchema.shape.texts.max(limits.max_texts),
    max_tokens: SearchTextsRequestSchema.shape.max_tokens.max(limits.max_tokens),
  }).meta(meta);
}

const EncodedSchema = z.strictObject({
  status: z.literal("encoded"), tokens_in: positive,
  vector: z.array(z.number().finite()).length(SEARCH_DIMENSIONS).refine(vector => vector.some(value => value !== 0)),
});
export const SearchSkipCodeSchema = TextSkipCodeSchema.extract(["EMPTY_TEXT", "TEXT_TOO_LARGE"]);
const SkippedSchema = z.strictObject({ status: z.literal("skipped"), code: SearchSkipCodeSchema, tokens_in: count });
export const SearchTextResultSchema = z.discriminatedUnion("status", [EncodedSchema, SkippedSchema]);
export type SearchTextResult = z.infer<typeof SearchTextResultSchema>;
export const SearchTextsResultSchema = z.strictObject({
  version, encoder: SearchIdentitySchema, results: z.array(SearchTextResultSchema).min(1), work: EncoderWorkSchema,
}).refine(({ results, work }) => {
  const encoded = results.filter(result => result.status === "encoded");
  return work.successful_texts === encoded.length && work.forwards === encoded.length
    && work.skips === results.length - encoded.length
    && work.tokens_in === encoded.reduce((total, result) => total + result.tokens_in, 0);
}, "Work must reconcile with the ordered results").meta(meta);

export const SearchRefusalSchema = z.strictObject({
  version, status: z.literal("refused"), code: EncoderErrorCodeSchema,
}).meta(meta);
export const SearchHealthSchema = z.strictObject({
  version, status: z.enum(["ready", "failed"]), pid: positive, encoder: SearchIdentitySchema,
}).meta(meta);

export function describeSearchRoutes(request: ReturnType<typeof boundedSearchRequest>) {
  const security = [{ SearchLease: [] }];
  const schema = (name: string) => ({ $ref: `#/components/schemas/${name}` });
  const content = (name: string) => ({ "application/json": { schema: schema(name) } });
  const refusal = { description: "Safe native refusal", content: content("SearchRefusal") };
  return {
    openapi: "3.1.0", info: { title: "Search encoder", version: SEARCH_VERSION },
    paths: {
      [SEARCH_ENCODE_PATH]: { post: {
        security, requestBody: { required: true, content: content("SearchTextsRequest") },
        responses: { 200: { description: "Ordered search vectors and skips", content: content("SearchTextsResult") },
          403: refusal, 413: refusal, 422: refusal, 500: refusal, 503: refusal },
      } },
      [SEARCH_HEALTH_PATH]: { get: { security, responses: {
        200: { description: "Native search encoder health", content: content("SearchHealth") }, 403: refusal,
      } } },
      [SEARCH_SCHEMA_PATH]: { get: { security, responses: { 200: { description: "OpenAPI document" }, 403: refusal } } },
    },
    components: {
      securitySchemes: { SearchLease: { type: "apiKey", in: "header", name: SEARCH_LEASE_HEADER } },
      schemas: {
        SearchTextsRequest: z.toJSONSchema(request),
        SearchTextsResult: z.toJSONSchema(SearchTextsResultSchema),
        SearchHealth: z.toJSONSchema(SearchHealthSchema),
        SearchRefusal: z.toJSONSchema(SearchRefusalSchema),
        SearchIdentity: z.toJSONSchema(SearchIdentitySchema),
        SearchBinding: z.toJSONSchema(SearchBindingSchema),
        SearchSettings: z.toJSONSchema(SearchSettingsSchema),
      },
    },
  };
}
