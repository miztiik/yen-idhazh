/** What may the server send its engine process, and what may that process answer? */
import { z } from "zod";
import { CompletionRequestSchema } from "./declare-serving-contracts";

const Count = z.int().nonnegative();
const Positive = z.int().positive();

export const EngineCommandSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("load"),
    library: z.string().min(1),
    weights: z.string().min(1),
    context_tokens: Positive,
    cpu_threads: Positive,
  }),
  z.strictObject({ type: z.literal("generate"), request: CompletionRequestSchema }),
]);
export type EngineCommand = z.infer<typeof EngineCommandSchema>;

export const EngineAnswerSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("loaded") }),
  z.strictObject({
    type: z.literal("generated"),
    content: z.string(),
    finish_reason: z.string().nullable().describe("The library's reason, such as stop or max_tokens."),
    prefill_tokens: Count,
    cached_tokens: Count,
    completion_tokens: Count,
    decode_tokens_per_second: z.number().nonnegative(),
    elapsed_ms: z.number().nonnegative().describe("Conversation setup, prefill and decode."),
  }),
  z.strictObject({
    type: z.literal("failed"),
    status: z.int().describe("The library's status code, or 2 when it gave none."),
    message: z.string().describe("Read only to name the failure; never logged, as it may quote the prompt."),
  }),
]);
export type EngineAnswer = z.infer<typeof EngineAnswerSchema>;
export type GeneratedAnswer = Extract<EngineAnswer, { type: "generated" }>;
export type FailedAnswer = Extract<EngineAnswer, { type: "failed" }>;
