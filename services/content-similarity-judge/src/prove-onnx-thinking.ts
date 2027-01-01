/** Did the ONNX build think within the budget, close it there, and answer the schema? */
import { CompletionRequestSchema, type CompletionRequest } from "../../serve-onnx/src/declare-serving-contracts";
import type { createOnnxServingClient } from "../../serve-onnx/src/request-serving";
import type { StreamedReplyLog } from "./log-streamed-reply";
import {
  answersProof, MatrixProofFailure, matrixProofPair, PROBE_RESPONSE_FORMAT, PROBE_SYSTEM,
} from "./prove-matrix-thinking";

export async function proveOnnxThinking(input: {
  client: Pick<ReturnType<typeof createOnnxServingClient>, "render" | "tokenize" | "complete">;
  actual: CompletionRequest; close: string; probeBudget: number; signal: AbortSignal; log: StreamedReplyLog;
}) {
  const { client, actual, close, probeBudget, signal, log } = input;
  const template = { messages: actual.messages, add_generation_prompt: true };
  const [on, off] = await Promise.all([
    client.render({ ...template, chat_template_kwargs: actual.chat_template_kwargs }, signal),
    client.render({ ...template, chat_template_kwargs: { ...actual.chat_template_kwargs, enable_thinking: false } }, signal),
  ]);
  if (on.prompt === off.prompt || !on.prompt.includes(matrixProofPair.left) || !on.prompt.includes(matrixProofPair.right)) {
    throw new MatrixProofFailure("template");
  }
  const marker = await client.tokenize({ content: close, add_special: false }, signal);
  if (marker.tokens.length === 0) throw new MatrixProofFailure("closing_marker");
  const calibration = CompletionRequestSchema.parse({
    ...actual,
    messages: actual.messages.map(message => message.role === "system" ? { ...message, content: PROBE_SYSTEM } : message),
    response_format: PROBE_RESPONSE_FORMAT,
  });
  const ask = async (label: string, request: CompletionRequest) => {
    log.note(label, "started");
    const reply = await client.complete(request, signal);
    const { content, reasoning_content } = reply.choices[0].message;
    log.delta({ reasoning_content: reasoning_content ?? undefined, content });
    log.end();
    log.note("reply", `finish=${reply.choices[0].finish_reason} content=${content}`);
    return reply;
  };
  // Without llama's budget message, the reasoning token count shows the cut.
  const forced = await ask("proof-forced", { ...calibration, reasoning_budget_tokens: probeBudget });
  if (forced.usage.completion_tokens_details.reasoning_tokens > probeBudget + marker.tokens.length) {
    throw new MatrixProofFailure("forced_close", "budget_not_held");
  }
  if (!answersProof(forced)) throw new MatrixProofFailure("forced_close", "invalid_visible_answer");
  const standard = await ask("proof-bounded", calibration);
  if (!standard.choices[0].message.reasoning_content?.trim()) throw new MatrixProofFailure("study_request", "no_thinking");
  if (!answersProof(standard)) throw new MatrixProofFailure("study_request", "invalid_visible_answer");
}
