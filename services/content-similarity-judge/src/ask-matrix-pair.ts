/** How is one pair asked, and which streamed reply counts as an answer? */
import { z } from "zod";
import { cleanReason } from "@idhazh/common-contracts/similarity-judge/reasons";
import { untrustedBlock } from "@idhazh/common-contracts/source-text";
import type { LlamaModelPreset } from "@idhazh/common-contracts/schemas/llama-serving";
import type { CompletionDelta } from "@idhazh/llama-serving/client";
import { StreamModelCompletionRequestSchema } from "@idhazh/llama-serving/contracts";
import type { GenerateModelCompletionResponse, StreamModelCompletionRequest } from "@idhazh/llama-serving/contracts";
import {
  MATRIX_TEXT_CHARS, MatrixVerdictSchema, type MatrixCase, type MatrixInput, type MatrixReading,
} from "./declare-canary-matrix";
import type { StreamedReplyLog } from "./log-streamed-reply";
import { readChatContent } from "./read-chat-verdict";
import { similarityChatRequest } from "./score-chat-pair";
import { shaText } from "./similarity-digests";

/** llama-serving's client is one; another server answers in the same reply shape. */
export type MatrixClient<Request = StreamModelCompletionRequest> = {
  stream(request: Request, onDelta: (delta: CompletionDelta) => void, signal: AbortSignal):
    Promise<GenerateModelCompletionResponse>;
};

/** Verdict first: the answer's keys are written in the order the schema declares them. */
export const matrixAnswerSchema = (maxChars: number) =>
  z.strictObject({ verdict: MatrixVerdictSchema, reason: z.string().min(1).max(maxChars) });

export function matrixResponseFormat(maxChars: number) {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(matrixAnswerSchema(maxChars), { target: "draft-7" });
  return { type: "json_schema" as const, json_schema: { name: "same_event_verdict", strict: true, schema } };
}

export function matrixMessages(
  input: MatrixInput, one: Pick<MatrixCase, "left" | "right" | "reading_order">,
) {
  const sides = [one.left.summary, one.right.summary] as const;
  const [first, second] = one.reading_order === "as_filed" ? sides : [sides[1], sides[0]];
  return [
    { role: "system" as const, content: input.prompt.system },
    {
      role: "user" as const,
      content: `First:\n${untrustedBlock(first)}\n\nSecond:\n${untrustedBlock(second)}\n\n${input.prompt.reask}`,
    },
  ];
}

/** The judge's own request controls, with the trial's prompt, answer shape and streaming. */
export function buildMatrixRequest(
  input: MatrixInput, model: LlamaModelPreset["summarizer"], one: Pick<MatrixCase, "left" | "right" | "reading_order">,
): StreamModelCompletionRequest {
  const maxChars = input.settings.reason_max_chars;
  const messages = matrixMessages(input, one);
  const judge = similarityChatRequest({
    judge: { ...input.judge, reasoning: input.settings.reasoning, explanation: { enabled: true, max_chars: maxChars } },
    model, system: input.prompt.system, canaries: [], windowHours: 0,
  }, one.left.summary, one.right.summary);
  return StreamModelCompletionRequestSchema.parse({
    ...judge, stream: true, stream_options: { include_usage: true },
    response_format: matrixResponseFormat(maxChars), messages,
  });
}

// The grammar asks for a bounded reason, but any reason keeps a readable verdict.
const ReadAnswer = z.strictObject({ verdict: MatrixVerdictSchema, reason: z.unknown().optional() });

export function readMatrixAnswer(reply: GenerateModelCompletionResponse, maxChars: number) {
  if (reply.choices[0]?.finish_reason !== "stop") return { refusal: "finish" as const };
  const answer = ReadAnswer.safeParse(readChatContent(reply));
  if (!answer.success) return { refusal: "answer_shape" as const };
  return { verdict: answer.data.verdict, ...cleanReason(answer.data.reason, maxChars) };
}

/** One streamed reading; a timeout or a failed reply keeps the text that arrived before it. */
export async function askMatrixPair<Request = StreamModelCompletionRequest>(
  client: MatrixClient<Request>, request: Request,
  options: { maxChars: number; timeoutMs: number; signal: AbortSignal; log: StreamedReplyLog },
): Promise<Exclude<MatrixReading, { state: "not_started" }>> {
  const { maxChars, timeoutMs, signal, log } = options;
  const request_sha256 = shaText(JSON.stringify(request));
  const text = { thinking: "", answer: "" };
  const start = performance.now();
  const measured = (reply?: GenerateModelCompletionResponse) => ({
    request_sha256, wall_ms: performance.now() - start,
    finish: reply?.choices[0]?.finish_reason ?? null,
    prompt_tokens: reply?.usage?.prompt_tokens ?? null,
    completion_tokens: reply?.usage?.completion_tokens ?? null,
    thought_tokens: reply?.usage?.completion_tokens_details?.reasoning_tokens ?? null,
    timings: reply?.timings ? {
      prompt_n: reply.timings.prompt_n ?? null, prompt_ms: reply.timings.prompt_ms ?? null,
      predicted_n: reply.timings.predicted_n ?? null, predicted_ms: reply.timings.predicted_ms ?? null,
    } : null,
    thinking: text.thinking.slice(0, MATRIX_TEXT_CHARS), answer: text.answer.slice(0, MATRIX_TEXT_CHARS),
  });
  const clock = AbortSignal.timeout(timeoutMs);
  let reply: GenerateModelCompletionResponse;
  try {
    reply = await client.stream(request, delta => {
      text.thinking += delta.reasoning_content ?? "";
      text.answer += delta.content ?? "";
      log.delta(delta);
    }, AbortSignal.any([signal, clock]));
  } catch (error) {
    // Both servers' errors carry a named failure code.
    const code = error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : null;
    if (signal.aborted || clock.aborted || code === "MODEL_TIMED_OUT") return { state: "timeout", ...measured() };
    return { state: "transport_error", ...measured(), failure: code ?? (error instanceof Error ? error.name : "Error") };
  } finally {
    log.end();
  }
  const answer = readMatrixAnswer(reply, maxChars);
  return answer.refusal
    ? { state: "invalid", ...measured(reply), refusal: answer.refusal }
    : { state: "accepted", ...measured(reply), ...answer };
}
