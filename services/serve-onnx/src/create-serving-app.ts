/** Which operations does the ONNX server offer, and what does each answer? */
import { createCompletionApp } from "@idhazh/serve-model-completions/app";
import { ServingError } from "@idhazh/serve-model-completions/failures";
import type { z } from "zod";
import { ONNX_EVENT_SOURCE } from "./declare-event-source";
import {
  CompletionRequestSchema, describeSchemas, ONNX_API_VERSION, ONNX_LEASE_HEADER, ReadinessSchema,
  RenderRequestSchema, ROUTES, TokenizeRequestSchema,
} from "./declare-serving-contracts";
import type { Readiness } from "./declare-serving-contracts";
import type { Engine } from "./own-engine";

function admit<Request>(schema: z.ZodType<Request>, body: unknown): Request {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ServingError("INVALID_REQUEST");
  return parsed.data;
}

export function createServingApp(input: {
  host: string;
  lease: string;
  readiness: Readiness;
  reasons: boolean;
  engine: Pick<Engine, "complete" | "render" | "tokenize">;
  maxRequestBytes: number;
  requestTimeoutMs: number;
}) {
  const readiness = ReadinessSchema.parse(input.readiness);
  const { engine } = input;
  return createCompletionApp({
    host: input.host, lease: { header: ONNX_LEASE_HEADER, value: input.lease }, version: ONNX_API_VERSION,
    eventSource: ONNX_EVENT_SOURCE, eventType: "serve-onnx.request",
    maxRequestBytes: input.maxRequestBytes, requestTimeoutMs: input.requestTimeoutMs,
    operations: [
      { name: "get-model-readiness", path: ROUTES.readiness, read: async () => readiness },
      { name: "get-onnx-schema", path: ROUTES.schema, read: async () => describeSchemas() },
      {
        name: "render-model-template", path: ROUTES.render, admit: body => {
          const request = admit(RenderRequestSchema, body);
          return signal => engine.render(request, signal);
        },
      },
      {
        name: "tokenize-model-text", path: ROUTES.tokenize, admit: body => {
          const request = admit(TokenizeRequestSchema, body);
          return signal => engine.tokenize(request, signal);
        },
      },
      {
        name: "generate-model-completion", path: ROUTES.complete, admit: body => {
          const request = admit(CompletionRequestSchema, body);
          const asksToThink = request.chat_template_kwargs?.enable_thinking === true;
          if (request.model !== readiness.model_id || (asksToThink && !input.reasons)) {
            throw new ServingError("INVALID_REQUEST");
          }
          return signal => engine.complete(request, signal);
        },
      },
    ],
  });
}
