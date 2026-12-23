/** How is the summary-only product parsed from a served completion? */
import { z } from "zod";
import type { CompletionClient, ModelRuntime } from "../config/load-model-runtime.js";
import type { NativeBounds } from "../config/load-generator-config.js";
import { SUMMARY_RESPONSE_FORMAT } from "../schemas/declare-summary-response-format.js";
import {
  SummaryFieldsSchema, SummaryReportedModelSchema, SummaryUsageSchema,
} from "../schemas/summary-result.schema.js";
import { buildModelRequest, completeBoundedModelRequest, readModelContent } from "./model-request.service.js";

const primaryChoice = z.object({
  index: z.literal(0).optional(),
  finish_reason: z.literal("stop"),
  message: z.object({
    content: z.string().nullable().optional(),
    reasoning_content: z.string().nullable().optional(),
  }).passthrough(),
}).passthrough();

export async function generateSummary(
  client: CompletionClient, runtime: ModelRuntime, systemPrompt: string, inputText: string,
  bounds: NativeBounds, signal?: AbortSignal,
) {
  const payload = buildModelRequest(runtime, systemPrompt, inputText, SUMMARY_RESPONSE_FORMAT);
  const response = await completeBoundedModelRequest(client, payload, bounds, signal);
  const choice = primaryChoice.parse(response.choices[0]);
  const answer = readModelContent({ choices: [choice] }, runtime);
  const data = SummaryFieldsSchema.parse(JSON.parse(answer));
  const usage = SummaryUsageSchema.parse({
    prompt_tokens: response.usage?.prompt_tokens ?? response.timings?.prompt_n ?? null,
    completion_tokens: response.usage?.completion_tokens ?? response.timings?.predicted_n ?? null,
  });
  return { data, model: SummaryReportedModelSchema.parse(response.model ?? null), usage };
}
