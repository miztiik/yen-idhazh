/** Which native text-encoder payloads can cross an owned boundary? */
import { z } from "zod";
import {
  boundedVerifyRequest,
  VERIFY_STORY_PAIRS_PATH,
  VerifierIdentitySchema,
  VerifierPresetFileSchema,
  VerifierPresetSchema,
  VerifyStoryPairsResultSchema,
} from "./declare-verifier-contracts";

export const ENCODER_VERSION = "2026-12-08" as const;
export const ENCODER_GROUP = "text-encoder" as const;
export const ENCODER_RUNTIME = "transformers-js-onnx-fp32" as const;
const route = `/api/${ENCODER_VERSION}`;
export const ENCODE_PATH = `${route}/encode-texts`;
export const HEALTH_PATH = `${route}/get-text-encoder-health`;
export const SCHEMA_PATH = `${route}/get-text-encoder-schema`;
export const LEASE_HEADER = "x-text-encoder-lease";

const meta = {
  version: ENCODER_VERSION,
  readCompatibility: "current_only; native routes and readers change together",
  changelog: [
    { version: ENCODER_VERSION, change: "Serve verified text-only FP32 ONNX vectors from the native API." },
    { version: "2026-12-06", change: "Declare bounded ordered text vectors and native refusals." },
  ],
};
const positive = z.int().positive();
const count = z.int().nonnegative();
const duration = z.number().finite().nonnegative();
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const revision = z.string().regex(/^[0-9a-f]{40}$/);
const version = z.literal(ENCODER_VERSION);
const stamped = {version, changelog: z.array(z.strictObject({ version: z.iso.date(), change: z.string().min(1) }))
  .min(1).max(5).refine(entries =>
    entries[0]?.version === ENCODER_VERSION && entries.every((entry, index) =>
      index === 0 || entry.version < entries[index - 1]!.version))};
export const AssetPathSchema = z.enum(["config.json", "tokenizer.json", "tokenizer_config.json",
  "onnx/model.onnx", "onnx/model.onnx_data"]);
export const PresetFileSchema = z.string().regex(/^config\/text-encoder\/presets\/[a-z0-9-]+\.json$/);
const modelFields = {
  model_id: z.string().regex(/^[\w.-]+\/[\w.-]+$/).refine(id => id.split("/").every(
    part => part !== "." && part !== "..")),
  revision, runtime: z.literal(ENCODER_RUNTIME),
  dimensions: z.literal(768),
  max_tokens: positive.max(8192),
};
const runtimeVersion = z.string().regex(/^\d+\.\d+\.\d+$/);
export const EncoderPresetSchema = z.strictObject({
  ...stamped, ...modelFields,
  runtime_versions: z.strictObject({ bun: runtimeVersion, transformers_js: runtimeVersion, onnxruntime_node: runtimeVersion }),
  prefix: z.string(), threads: positive,
  assets: z.array(z.strictObject({ path: AssetPathSchema, bytes: positive, sha256 }))
    .length(AssetPathSchema.options.length)
    .refine(assets => new Set(assets.map(asset => asset.path)).size === assets.length),
}).meta(meta);
export type EncoderPreset = z.infer<typeof EncoderPresetSchema>;
export const EncoderSettingsSchema = z.strictObject({
  version: z.enum(["2026-12-08", "2026-12-11", "2026-12-15", "2026-12-20"]),
  changelog: z.array(z.strictObject({ version: z.iso.date(), change: z.string().min(1) }))
    .min(1).max(5).refine(entries =>
      entries.every((entry, index) => index === 0 || entry.version < entries[index - 1]!.version)),
  default_preset_file: PresetFileSchema,
  verifier_preset_file: VerifierPresetFileSchema.nullable().default(null),
  asset_timeout_ms: positive,
  max_body_bytes: positive, body_read_timeout_ms: positive,
  max_texts: positive, max_text_chars: positive, max_work_tokens: positive,
  max_verify_pairs: positive.default(64),
  max_verify_pair_chars: positive.default(16384),
  max_verify_work_tokens: positive.default(65536),
  max_response_bytes: positive, request_timeout_ms: positive, lease_bytes: positive.min(16),
  logging: z.strictObject({ level: z.enum(["DEBUG", "INFO", "WARNING", "ERROR"]) }),
}).refine(value =>
  value.changelog[0]?.version === value.version
  && value.body_read_timeout_ms < value.request_timeout_ms
  && value.max_text_chars <= value.max_body_bytes
  && value.max_verify_pair_chars <= value.max_body_bytes).meta(meta);
export type EncoderSettings = z.infer<typeof EncoderSettingsSchema>;

export const EncoderIdentitySchema = z.strictObject({ ...modelFields, preset_sha256: sha256 }).meta(meta);
export type EncoderIdentity = z.infer<typeof EncoderIdentitySchema>;
export const EncoderBindingSchema = z.strictObject({
  version, origin: z.string().regex(/^http:\/\/(?:127\.0\.0\.1|\[::1\]):[1-9]\d{0,4}$/).refine(value =>
    Number(value.slice(value.lastIndexOf(":") + 1)) <= 65535),
  pid: positive, lease: z.string().regex(/^(?:[0-9a-f]{2}){16,}$/),
  preset_file: PresetFileSchema, encoder: EncoderIdentitySchema,
  request_timeout_ms: positive, max_response_bytes: positive,
}).meta(meta);
export type EncoderBinding = z.infer<typeof EncoderBindingSchema>;
export const EncodeTextsRequestSchema = z.strictObject({
  texts: z.array(z.string().refine(text => !/[\uD800-\uDFFF]/u.test(text), "Must be valid UTF-8")).min(1),
}).meta(meta);
export function boundedEncodeRequest(maxTexts: number) {
  return EncodeTextsRequestSchema.extend({ texts: EncodeTextsRequestSchema.shape.texts.max(maxTexts) }).meta(meta);
}
export const TextSkipCodeSchema = z.enum(["EMPTY_TEXT", "TEXT_TOO_LARGE", "TOKEN_LIMIT", "WORK_LIMIT"]);
const EncodedSchema = z.strictObject({
  status: z.literal("encoded"), tokens_in: positive,
  vector: z.array(z.number().finite()).length(modelFields.dimensions.value)
    .refine(vector => vector.some(value => value !== 0)),
});
const SkippedSchema = z.strictObject({ status: z.literal("skipped"), code: TextSkipCodeSchema, tokens_in: count });
export const TextResultSchema = z.discriminatedUnion("status", [EncodedSchema, SkippedSchema]);
export type TextResult = z.infer<typeof TextResultSchema>;
export const EncoderWorkSchema = z.strictObject({
  tokens_in: count, successful_texts: count, forwards: count,
  model_seconds: duration, elapsed_ms: duration, skips: count,
}).refine(work => work.successful_texts <= work.forwards);
export type EncoderWork = z.infer<typeof EncoderWorkSchema>;
export const EncodeTextsResultSchema = z.strictObject({
  version, encoder: EncoderIdentitySchema, results: z.array(TextResultSchema).min(1), work: EncoderWorkSchema,
}).refine(({ results, work }) => {
  const encoded = results.filter(result => result.status === "encoded");
  return work.successful_texts === encoded.length && work.forwards === encoded.length
    && work.skips === results.length - encoded.length
    && work.tokens_in === encoded.reduce((total, result) => total + result.tokens_in, 0);
}).meta(meta);
export const EncoderErrorCodeSchema = z.enum([
  "HOST_FORBIDDEN", "ORIGIN_FORBIDDEN", "LEASE_FORBIDDEN", "INVALID_REQUEST", "BODY_TOO_LARGE",
  "UNSUPPORTED_MEDIA", "INPUT_TIMEOUT", "NOT_FOUND", "METHOD_NOT_ALLOWED", "BUSY", "ENCODING_FAILED",
  "RESPONSE_TOO_LARGE",
]);
export type EncoderErrorCode = z.infer<typeof EncoderErrorCodeSchema>;
export const EncoderRefusalSchema = z.strictObject({ version, status: z.literal("refused"), code: EncoderErrorCodeSchema }).meta(meta);
export const EncoderHealthSchema = z.strictObject({
  version, status: z.enum(["ready", "failed"]), pid: positive, encoder: EncoderIdentitySchema,
}).meta(meta);

export function describeEncoderRoutes(
  request: ReturnType<typeof boundedEncodeRequest>,
  verifyRequest: ReturnType<typeof boundedVerifyRequest> = boundedVerifyRequest(64),
) {
  const security = [{ EncoderLease: [] }];
  const schema = (name: string) => ({ $ref: `#/components/schemas/${name}` });
  const content = (name: string) => ({ "application/json": { schema: schema(name) } });
  const refusal = { description: "Safe native refusal", content: content("EncoderRefusal") };
  return {
    openapi: "3.1.0", info: { title: "Text encoder", version: ENCODER_VERSION },
    paths: {
      [ENCODE_PATH]: { post: {
        security, requestBody: { required: true, content: content("EncodeTextsRequest") },
        responses: { 200: { description: "Ordered vectors and skips", content: content("EncodeTextsResult") },
          403: refusal, 413: refusal, 422: refusal, 500: refusal, 503: refusal },
      } },
      [VERIFY_STORY_PAIRS_PATH]: { post: {
        security, requestBody: { required: true, content: content("VerifyStoryPairsRequest") },
        responses: { 200: { description: "Ordered sequence-pair event verifications", content: content("VerifyStoryPairsResult") },
          403: refusal, 413: refusal, 422: refusal, 500: refusal, 503: refusal },
      } },
      [HEALTH_PATH]: { get: { security, responses: {
        200: { description: "Native encoder health", content: content("EncoderHealth") }, 403: refusal,
      } } },
      [SCHEMA_PATH]: { get: { security, responses: { 200: { description: "OpenAPI document" }, 403: refusal } } },
    },
    components: {
      securitySchemes: { EncoderLease: { type: "apiKey", in: "header", name: LEASE_HEADER } },
      schemas: {
        EncodeTextsRequest: z.toJSONSchema(request),
        EncodeTextsResult: z.toJSONSchema(EncodeTextsResultSchema),
        VerifyStoryPairsRequest: z.toJSONSchema(verifyRequest),
        VerifyStoryPairsResult: z.toJSONSchema(VerifyStoryPairsResultSchema),
        VerifierIdentity: z.toJSONSchema(VerifierIdentitySchema),
        VerifierPreset: z.toJSONSchema(VerifierPresetSchema),
        EncoderHealth: z.toJSONSchema(EncoderHealthSchema),
        EncoderRefusal: z.toJSONSchema(EncoderRefusalSchema),
        EncoderBinding: z.toJSONSchema(EncoderBindingSchema),
        EncoderSettings: z.toJSONSchema(EncoderSettingsSchema),
        EncoderPreset: z.toJSONSchema(EncoderPresetSchema),
      },
    },
  };
}
