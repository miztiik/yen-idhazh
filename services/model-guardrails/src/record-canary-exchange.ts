/** Capture the actual template turns, rendered prompt, and reply of one canary. */
import { z } from "zod";
import { isSyntheticCanarySource, STANDALONE_CANARY_PIPELINE } from "./declare-canary-exchange";
import type { CanarySummaryExchange, CanarySummaryScope } from "./declare-canary-exchange";
import type { CanaryCase } from "./declare-canary-case";
import type { GuardrailsModelClient } from "./read-bound-guardrails-model";
import { readChatCompletion } from "./read-chat-completion";

const TemplateTurnsSchema = z.tuple([
  z.object({ role: z.literal("system"), content: z.string() }),
  z.object({ role: z.literal("user"), content: z.string() }),
]);

function responseText(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function tokenRate(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

export function syntheticCanaryCase(
  canary: CanaryCase,
): Extract<CanarySummaryExchange["case"], { kind: "canary" }> | undefined {
  return isSyntheticCanarySource(canary.source_url)
    ? { kind: "canary", id: canary.id, source: canary.source_url }
    : undefined;
}

export function startCanaryExchangeReport(
  scope: CanarySummaryScope | undefined,
  request: Omit<CanarySummaryScope, "handoff_root"> & { pipeline_name: string },
) {
  if (scope === undefined || request.pipeline_name !== STANDALONE_CANARY_PIPELINE ||
      scope.run_id !== request.run_id || scope.attempt !== request.attempt || scope.git_sha !== request.git_sha) {
    return undefined;
  }
  const exchanges: CanarySummaryExchange[] = [];
  return {
    exchanges,
    handoffRoot: scope.handoff_root,
    forCase(caseId: CanarySummaryExchange["case"], client: GuardrailsModelClient): GuardrailsModelClient {
      const exchange: CanarySummaryExchange = {
        case: caseId, system_prompt: null, input_text: null, rendered_prompt: null, reply: null,
      };
      exchanges.push(exchange);
      function recordTurns(messages: unknown) {
        const [system, user] = TemplateTurnsSchema.parse(messages);
        exchange.system_prompt = system.content;
        exchange.input_text = user.content;
      }
      return {
        ...client,
        async render(body, signal) {
          recordTurns(body.messages);
          const result = await client.render(body, signal);
          exchange.rendered_prompt = result.prompt;
          return result;
        },
        async complete(body, signal) {
          const result = await client.complete(body, signal);
          recordTurns(body.messages);
          const reply = readChatCompletion(result);
          exchange.reply = {
            content: responseText(reply.content),
            reasoning: responseText(reply.reasoningContent),
            prefill_tokens_per_second: tokenRate(result.timings?.prompt_per_second),
            decode_tokens_per_second: tokenRate(result.timings?.predicted_per_second),
          };
          return result;
        },
      };
    },
  };
}

export type CanaryExchangeReport = NonNullable<ReturnType<typeof startCanaryExchangeReport>>;
