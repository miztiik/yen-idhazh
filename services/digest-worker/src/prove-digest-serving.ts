/** Prove Digest template sanitization and constrained summary and chart replies before admitting articles. */
import { join } from "node:path";
import { buildReasoningRequestFields } from "@idhazh/common-contracts/reasoning-request-fields";
import { proveModelEntry } from "@idhazh/llama-serving/prove-model-entry";
import { loadServingSettings } from "@idhazh/llama-serving/settings";
import type { ServingTaskClient } from "@idhazh/llama-serving/admitted-task";
import { deriveDigestTurnMarkers } from "./derive-digest-turn-markers";
import { buildDigestEntryProof, createDigestModelExchange } from "./digest-model-exchange";
import { requireDigestReadiness } from "./read-digest-serving-model";

// The proof tests the decoder's constraint, not how long a reasoning model thinks.
const PROOF_REASONING_TOKENS = 0;

export async function proveDigestServing(root: string, configRoot: string, task: ServingTaskClient) {
  const [exchange, settings] = await Promise.all([
    createDigestModelExchange(root, task, configRoot),
    loadServingSettings(join(root, "config")),
  ]);
  const { runtime, client } = exchange;
  requireDigestReadiness(runtime, task.readiness);
  await deriveDigestTurnMarkers({
    client, chatTemplateKwargs: runtime.chatTemplateKwargs, thinkingClose: runtime.thinkingClose, signal: task.signal,
  });
  for (const { requiredFields, makeRequest } of buildDigestEntryProof(exchange)) {
    await proveModelEntry({
      requiredFields, outputTokens: settings.entry_proof_output_tokens,
      async complete(probe) {
        const reply = await client.complete({
          ...makeRequest(probe),
          ...buildReasoningRequestFields({
            chatTemplateKwargs: runtime.chatTemplateKwargs, thinking: runtime.thinkingEnabled,
            budgetTokens: runtime.thinkingEnabled ? PROOF_REASONING_TOKENS : undefined,
          }),
        }, task.signal);
        const choice = reply.choices[0];
        if (choice?.finish_reason !== "stop" || (!runtime.thinkingEnabled && choice.message.reasoning_content)) {
          throw new Error("The Digest decoder proof did not finish in the configured reasoning mode");
        }
        return { content: choice.message.content ?? null, finishReason: choice.finish_reason };
      },
    });
  }
}
