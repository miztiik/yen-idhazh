/** Which native text-encoder wire contracts does the cluster service validate? */
import { z } from "zod";

export const ENCODER_VERSION = "2026-12-08" as const;
export const ENCODER_RUNTIME = "transformers-js-onnx-fp32" as const;
const route = `/api/${ENCODER_VERSION}`;
export const ENCODE_PATH = `${route}/encode-texts` as const;
export const HEALTH_PATH = `${route}/get-text-encoder-health` as const;
export const SCHEMA_PATH = `${route}/get-text-encoder-schema` as const;
export const LEASE_HEADER = "x-text-encoder-lease" as const;

const positive = z.int().positive();
const count = z.int().nonnegative();
const duration = z.number().finite().nonnegative();
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const revision = z.string().regex(/^[0-9a-f]{40}$/);
const version = z.literal(ENCODER_VERSION);

export const PresetFileSchema = z.string().regex(/^config\/text-encoder\/presets\/[a-z0-9-]+\.json$/);

export const EncoderIdentitySchema = z.strictObject({
  model_id: z.string().regex(/^[\w.-]+\/[\w.-]+$/).refine(
    id => id.split("/").every(part => part !== "." && part !== ".."),
  ),
  revision,
  runtime: z.literal(ENCODER_RUNTIME),
  dimensions: z.literal(768),
  max_tokens: positive.max(8192),
  preset_sha256: sha256,
});
export type EncoderIdentity = z.infer<typeof EncoderIdentitySchema>;

export const EncoderBindingSchema = z.strictObject({
  version,
  origin: z.string().regex(/^http:\/\/(?:127\.0\.0\.1|\[::1\]):[1-9]\d{0,4}$/).refine(
    value => Number(value.slice(value.lastIndexOf(":") + 1)) <= 65535,
  ),
  pid: positive,
  lease: z.string().regex(/^(?:[0-9a-f]{2}){16,}$/),
  preset_file: PresetFileSchema,
  encoder: EncoderIdentitySchema,
  request_timeout_ms: positive,
  max_response_bytes: positive,
});
export type EncoderBinding = z.infer<typeof EncoderBindingSchema>;

export const TextSkipCodeSchema = z.enum(["EMPTY_TEXT", "TEXT_TOO_LARGE", "TOKEN_LIMIT", "WORK_LIMIT"]);

const EncodedSchema = z.strictObject({
  status: z.literal("encoded"),
  tokens_in: positive,
  vector: z.array(z.number().finite()).length(768).refine(vector => vector.some(value => value !== 0)),
});
const SkippedSchema = z.strictObject({
  status: z.literal("skipped"),
  code: TextSkipCodeSchema,
  tokens_in: count,
});
export const TextResultSchema = z.discriminatedUnion("status", [EncodedSchema, SkippedSchema]);
export type TextResult = z.infer<typeof TextResultSchema>;

export const EncoderWorkSchema = z.strictObject({
  tokens_in: count,
  successful_texts: count,
  forwards: count,
  model_seconds: duration,
  elapsed_ms: duration,
  skips: count,
}).refine(work => work.successful_texts <= work.forwards);

export const EncodeTextsResultSchema = z.strictObject({
  version,
  encoder: EncoderIdentitySchema,
  results: z.array(TextResultSchema).min(1),
  work: EncoderWorkSchema,
}).refine(({ results, work }) => {
  const encoded = results.filter(result => result.status === "encoded");
  return (
    work.successful_texts === encoded.length
    && work.forwards === encoded.length
    && work.skips === results.length - encoded.length
    && work.tokens_in === results.reduce((total, result) => total + result.tokens_in, 0)
  );
});

export const EncoderErrorCodeSchema = z.enum([
  "HOST_FORBIDDEN", "ORIGIN_FORBIDDEN", "LEASE_FORBIDDEN", "INVALID_REQUEST", "BODY_TOO_LARGE",
  "UNSUPPORTED_MEDIA", "INPUT_TIMEOUT", "NOT_FOUND", "METHOD_NOT_ALLOWED", "BUSY", "ENCODING_FAILED",
  "RESPONSE_TOO_LARGE",
]);
export const EncoderRefusalSchema = z.strictObject({
  version,
  status: z.literal("refused"),
  code: EncoderErrorCodeSchema,
});
export const EncoderHealthSchema = z.strictObject({
  version,
  status: z.enum(["ready", "failed"]),
  pid: positive,
  encoder: EncoderIdentitySchema,
});
