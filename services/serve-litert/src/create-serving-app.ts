/** Which operations does the LiteRT server offer, and what does each answer? */
import { createCompletionApp } from "@idhazh/serve-model-completions/app";
import { z } from "zod";
import { LITERT_EVENT_SOURCE } from "./declare-event-source";
import {
  CompletionRequestSchema, CompletionResponseSchema, FailureSchema, LITERT_API_VERSION, ReadinessSchema, ROUTES,
  ServingError,
} from "./declare-serving-contracts";
import type { CompletionRequest, CompletionResponse, Readiness } from "./declare-serving-contracts";

export function createServingApp(input: {
  host: string;
  readiness: Readiness;
  complete: (request: CompletionRequest, signal: AbortSignal) => Promise<CompletionResponse>;
  maxRequestBytes: number;
  requestTimeoutMs: number;
}) {
  const readiness = ReadinessSchema.parse(input.readiness);
  return createCompletionApp({
    host: input.host, version: LITERT_API_VERSION, eventSource: LITERT_EVENT_SOURCE, eventType: "serve-litert.request",
    maxRequestBytes: input.maxRequestBytes, requestTimeoutMs: input.requestTimeoutMs,
    operations: [
      { name: "get-model-readiness", path: ROUTES.readiness, read: async () => readiness },
      {
        name: "get-litert-schema", path: ROUTES.schema, read: async () => ({
          version: LITERT_API_VERSION,
          request: z.toJSONSchema(CompletionRequestSchema),
          response: z.toJSONSchema(CompletionResponseSchema),
          readiness: z.toJSONSchema(ReadinessSchema),
          failure: z.toJSONSchema(FailureSchema),
        }),
      },
      {
        name: "generate-model-completion", path: ROUTES.complete, admit: body => {
          const parsed = CompletionRequestSchema.safeParse(body);
          if (!parsed.success || parsed.data.model !== readiness.model_id) throw new ServingError("INVALID_REQUEST");
          return signal => input.complete(parsed.data, signal);
        },
      },
    ],
  });
}
