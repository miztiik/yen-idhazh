/** How does one caller request preserve its full analysis, private events and measurements? */
import { performance } from "node:perf_hooks";
import { createChildContext } from "@idhazh/common-contracts/create-operation-context";
import type { OperationMetadata } from "@idhazh/common-contracts/schemas/operation-metadata";
import {
  type SummarizeRequest,
  SummarizeRequestSchema,
} from "./contracts/analysis-request.schema.js";
import {
  type SummaryStructuredOutput,
  SummaryStructuredOutputSchema,
} from "./contracts/analysis-result.schema.js";
import { prepareApiInput } from "./prepare-api-input.js";
import {
  getVmstatSwap,
  getMemorySnapshot,
  finalizeSwapMetrics,
} from "./collect-measurements.js";
import {
  buildInferencePrompt,
  generateFullAnalysis,
} from "./query-analysis.js";
import { deriveTokenMetrics } from "./derive-token-metrics.js";
import { PipelineEventBus } from "./publish-events.js";
import type { CompletionClient, ModelRuntime } from "../../services/summary-generator/src/config/load-model-runtime.js";
import type { SendHttpRequest } from "../../services/summary-generator/src/api/read-http-body.js";
import { loadAnalysisSettings, type AnalysisSettings } from "./load-analysis-config.js";

export async function orchestratePipeline(
  requestInput: SummarizeRequest,
  eventBus: PipelineEventBus,
  runtime: ModelRuntime,
  context: OperationMetadata,
  transport: {
    connectModel: (context: OperationMetadata, signal?: AbortSignal) => CompletionClient;
    sendSource?: SendHttpRequest;
  },
  settings: AnalysisSettings = loadAnalysisSettings(),
  signal?: AbortSignal,
): Promise<SummaryStructuredOutput> {
  const validatedInput = SummarizeRequestSchema.parse(requestInput);
  const controls = settings.config;

  const systemPrompt = validatedInput.system_prompt;
  const serverUrl = runtime.native_origin;
  const modelName = runtime.request.model;
  if (validatedInput.server_url && validatedInput.server_url.replace(/\/$/, "") !== serverUrl.replace(/\/$/, "")) {
    throw new Error("server_url must match the committed model_server.base_url.");
  }
  if (validatedInput.model_name && validatedInput.model_name !== modelName) {
    throw new Error("model_name must match the selected model declaration.");
  }

  const prepared = await prepareApiInput(validatedInput, context,
    progress => eventBus.emitEvent(progress.type, progress.data, progress.context),
    transport.sendSource, controls, signal);
  const targetText = prepared.input_text;
  const sourceAudit = prepared.source_audit;
  const inputContext = prepared.input_context;

  const { fullSystemPrompt, userPrompt } = buildInferencePrompt(
    systemPrompt,
    sourceAudit.sourceTitle,
    targetText,
    settings.analysisPrompt,
  );

  eventBus.emitEvent("INPUT_RESOLVED", {
    modelName,
    sourceType: sourceAudit.sourceType,
    sourceIdentifier: sourceAudit.sourceIdentifier,
    sourceTitle: sourceAudit.sourceTitle,
    wordCount: prepared.original_word_count,
    charCount: targetText.length,
    inputText: targetText,
    systemPrompt: fullSystemPrompt,
    userPrompt,
  }, context);

  // 2. Telemetry Baseline
  const vmstatStart = getVmstatSwap();
  const pin = runtime.model_process;
  let peakProcessSwapMb = getMemorySnapshot(pin).process?.vmSwapMb ?? null;

  const inferenceContext = createChildContext(context, {
    links: inputContext ? [{ traceId: inputContext.traceId, spanId: inputContext.spanId }] : [],
  });

  // 3. Execution Phase
  let timing: { startedAt: number; heartbeat: ReturnType<typeof setInterval> } | undefined;
  let inferenceResult;
  try {
    inferenceResult = await generateFullAnalysis(
      transport.connectModel(inferenceContext, signal),
      runtime,
      fullSystemPrompt,
      userPrompt,
      inferenceContext,
      operation => {
        eventBus.emitEvent("INFERENCE_DISPATCHED", {
          serverUrl,
          targetModel: modelName,
          sourceType: sourceAudit.sourceType,
          wordCount: prepared.original_word_count,
          charCount: targetText.length,
        }, operation);
        const startedAt = performance.now();
        const heartbeat = setInterval(() => {
          const memory = getMemorySnapshot(pin).process;
          if (memory) peakProcessSwapMb = Math.max(peakProcessSwapMb ?? memory.vmSwapMb, memory.vmSwapMb);
          eventBus.recordDiagnostic({
            code: "INFERENCE_WAITING",
            traceId: operation.traceId,
            spanId: operation.spanId,
            elapsedSeconds: Math.round((performance.now() - startedAt) / 1000),
            rssMb: memory?.vmRssMb ?? null,
            swapMb: memory?.vmSwapMb ?? null,
          });
        }, controls.heartbeat_ms);
        timing = { startedAt, heartbeat };
      },
      controls,
      signal,
    );
  } finally {
    if (timing) clearInterval(timing.heartbeat);
  }

  if (!timing) throw new Error("Inference completed without dispatch.");
  const totalDurationMs = Math.round(performance.now() - timing.startedAt);
  const swapMetrics = finalizeSwapMetrics(pin, peakProcessSwapMb, vmstatStart);

  const tokenMetrics = deriveTokenMetrics(inferenceResult, totalDurationMs);

  eventBus.emitEvent("INFERENCE_COMPLETED", {
    modelName,
    sourceType: sourceAudit.sourceType,
    tokenMetrics,
    swapMetrics,
    rawOutput: inferenceResult.rawContent,
  }, inferenceResult.context);

  const structuredOutput: SummaryStructuredOutput = {
    ...inferenceResult.parsedAnalysis,
    compression_ratio: `${((inferenceResult.rawContent.length / targetText.length) * 100).toFixed(1)}%`,
    raw_output: inferenceResult.rawContent,
    source_audit: sourceAudit,
    token_metrics: tokenMetrics,
    swap_metrics: swapMetrics,
    input_text: targetText,
    system_prompt: fullSystemPrompt,
    user_prompt: userPrompt,
  };

  // Validate the final aggregate object with Zod contract
  const validatedFinalResult = SummaryStructuredOutputSchema.parse(structuredOutput);
  eventBus.emitEvent("OUTPUT_STRUCTURED", validatedFinalResult, context);

  return validatedFinalResult;
}