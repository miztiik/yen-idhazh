/** Time a source-analysis call only when the owned service returns its trace. */
import { readTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import {
  analyzeDigestArticle,
} from "./analyze-digest-article";
import type { DigestTextAnalysisResult } from "./analyze-digest-article";
import { measureDigestOperations } from "./measure-digest-operations";

const TASK = "run-ner-spacy";

export async function observeDigestTextAnalysis(
  input: Parameters<typeof analyzeDigestArticle>[0] & {
    operation: OperationMetadata;
    measurementOperation?: OperationMetadata;
    observations: ReturnType<typeof measureDigestOperations>;
  },
): Promise<DigestTextAnalysisResult> {
  let receivingSpanId: string | undefined;
  let elapsedMs: number | undefined;
  let result: DigestTextAnalysisResult | undefined;
  try {
    result = await analyzeDigestArticle({
      ...input,
      onResponse: response => {
        const trace = readTraceContext({
          traceparent: response.headers.get("traceparent") ?? undefined,
          tracestate: response.headers.get("tracestate") ?? undefined,
        });
        if (trace !== undefined && trace.traceId === input.operation.traceId
          && trace.spanId !== input.operation.spanId) {
          receivingSpanId = trace.spanId;
        }
      },
      onHttpDuration: duration => { elapsedMs = duration; },
    });
    return result;
  } finally {
    if (receivingSpanId === undefined || elapsedMs === undefined || input.measurementOperation === undefined) {
      input.observations.markUnavailable(TASK);
    } else {
      try {
        input.observations.add(TASK, {
          operation: input.measurementOperation,
          outcome: input.signal.aborted ? "cancelled" : result?.outcome === "ok" ? "success" : "error",
        }, elapsedMs, receivingSpanId);
      } catch {
        input.observations.markUnavailable(TASK);
      }
    }
  }
}
