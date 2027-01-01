/** What may the server send its ONNX engine process, and what may that process answer? */
import { ServerOnnxModelSchema } from "@idhazh/common-contracts/config-files/onnx-model";
import { FAILURE_STATUS } from "@idhazh/serve-model-completions/failures";
import type { FailureCode } from "@idhazh/serve-model-completions/failures";
import { z } from "zod";
import {
  CompletionRequestSchema, ReadinessSchema, RenderRequestSchema, TokenizeRequestSchema, WeightFileSchema,
} from "./declare-serving-contracts";

const Count = z.int().nonnegative();

export const EngineCommandSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("load"), model: ServerOnnxModelSchema, cache_dir: z.string().min(1), int8_math: z.boolean(),
  }),
  z.strictObject({ type: z.literal("render"), request: RenderRequestSchema }),
  z.strictObject({ type: z.literal("tokenize"), request: TokenizeRequestSchema }),
  z.strictObject({ type: z.literal("generate"), request: CompletionRequestSchema }),
]);
export type EngineCommand = z.infer<typeof EngineCommandSchema>;

export const EngineAnswerSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("loaded"),
    revision: ReadinessSchema.shape.revision,
    files: z.array(WeightFileSchema).min(1),
    runtime_versions: ReadinessSchema.shape.runtime_versions,
  }),
  z.strictObject({ type: z.literal("rendered"), prompt: z.string() }),
  z.strictObject({ type: z.literal("tokenized"), tokens: z.array(Count) }),
  z.strictObject({
    type: z.literal("generated"),
    content: z.string(),
    reasoning_content: z.string().nullable(),
    finish_reason: z.enum(["stop", "length"]),
    prompt_tokens: Count,
    completion_tokens: Count,
    reasoning_tokens: Count,
    prompt_ms: z.number().nonnegative(),
    predicted_ms: z.number().nonnegative(),
  }),
  z.strictObject({
    type: z.literal("failed"),
    code: z.enum(Object.keys(FAILURE_STATUS) as [FailureCode, ...FailureCode[]]),
    message: z.string().describe("Read only to name a load failure; a request's is dropped, as it may quote it."),
  }),
]);
export type EngineAnswer = z.infer<typeof EngineAnswerSchema>;
export type LoadedAnswer = Extract<EngineAnswer, { type: "loaded" }>;
export type GeneratedAnswer = Extract<EngineAnswer, { type: "generated" }>;
