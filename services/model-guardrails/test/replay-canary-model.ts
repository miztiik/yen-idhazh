/** Read old recorded canary exchanges through the typed client boundary. */
import { GenerateModelCompletionResponseSchema, RenderModelTemplateResponseSchema } from "@idhazh/llama-serving/contracts";
import type { ActiveModelRuntime, ModelTransport } from "../src/load-model-runtime";
import type { GuardrailsModelClient } from "../src/read-bound-guardrails-model";

export function recordedGuardrailsClient(runtime: ActiveModelRuntime, send: ModelTransport): GuardrailsModelClient {
  return {
    async render(body, signal) {
      return RenderModelTemplateResponseSchema.parse(await send(`${runtime.baseUrl}/apply-template`, body, runtime.timeoutMs, signal));
    },
    async complete(body, signal) {
      return GenerateModelCompletionResponseSchema.parse(await send(`${runtime.baseUrl}/v1/chat/completions`, body, runtime.timeoutMs, signal));
    },
  };
}
