/** How is the full-analysis product parsed from a served completion? */
import type { OperationMetadata } from "@idhazh/common-contracts/schemas/operation-metadata";
import type { GenerateModelCompletionResponse } from "@idhazh/llama-serving/contracts";
import type { CompletionClient, ModelRuntime } from "../../services/summary-generator/src/config/load-model-runtime.js";
import {
  buildModelRequest, completeBoundedModelRequest, readModelContent,
} from "../../services/summary-generator/src/services/model-request.service.js";
import { RawModelAnalysisSchema, type RawModelAnalysis } from "./contracts/analysis-result.schema.js";
import type { NativeBounds } from "../../services/summary-generator/src/config/load-generator-config.js";
import { loadAnalysisConfig, loadAnalysisSettings } from "./load-analysis-config.js";

export type LlamaInferenceTimings = NonNullable<GenerateModelCompletionResponse["timings"]>;
export interface LlamaInferenceResponse {
  context: OperationMetadata;
  rawContent: string;
  parsedAnalysis: RawModelAnalysis;
  usage: { prompt_tokens: number | null; completion_tokens: number | null; total_tokens: number | null };
  timings: LlamaInferenceTimings;
}
export function buildInferencePrompt(
  systemPrompt: string, documentTitle: string, documentText: string,
  analysisPrompt = loadAnalysisSettings().analysisPrompt,
) {
  return {
    fullSystemPrompt: `${systemPrompt}\n\n${analysisPrompt}`,
    userPrompt: `Document Title: ${documentTitle}\n\nContent:\n"""\n${documentText}\n"""`,
  };
}
export async function generateFullAnalysis(
  client: CompletionClient,
  runtime: ModelRuntime, systemPrompt: string, userPrompt: string,
  context: OperationMetadata, onDispatched?: (context: OperationMetadata) => void,
  bounds: NativeBounds = loadAnalysisConfig(),
  signal?: AbortSignal,
): Promise<LlamaInferenceResponse> {
  onDispatched?.(context);
  const payload = buildModelRequest(runtime, systemPrompt, userPrompt, { type: "json_object" });
  const response = await completeBoundedModelRequest(client, payload, bounds, signal);
  const rawContent = response.choices[0].message.content ?? "";
  const answer = readModelContent(response, runtime);
  const jsonMatch = answer.match(/\{[\s\S]*\}/);
  const parsed: unknown = JSON.parse(jsonMatch ? jsonMatch[0] : answer);
  const parsedAnalysis = RawModelAnalysisSchema.parse(parsed);
  const promptTokens = response.usage?.prompt_tokens ?? response.timings?.prompt_n ?? null;
  const completionTokens = response.usage?.completion_tokens ?? response.timings?.predicted_n ?? null;
  return {
    context, rawContent, parsedAnalysis,
    usage: {
      prompt_tokens: promptTokens, completion_tokens: completionTokens,
      total_tokens: response.usage?.total_tokens
        ?? (promptTokens !== null && completionTokens !== null ? promptTokens + completionTokens : null),
    },
    timings: response.timings ?? {},
  };
}
