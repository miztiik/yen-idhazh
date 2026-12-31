/** Did the loaded model open and close bounded thinking before a structured answer? */
import { z } from "zod";
import type { createServingClient } from "@idhazh/llama-serving/client";
import type { GenerateModelCompletionResponse, StreamModelCompletionRequest } from "@idhazh/llama-serving/contracts";
import type { MatrixResult } from "./declare-canary-matrix";
import type { StreamedReplyLog } from "./log-streamed-reply";
import { readChatContent } from "./read-chat-verdict";

type Client = Pick<ReturnType<typeof createServingClient>, "render" | "tokenize" | "stream">;
type FailedProof = Exclude<MatrixResult["proof"], "not_run" | "proved">;

export class MatrixProofFailure extends Error {
  constructor(readonly proof: FailedProof, readonly check: string = proof) {
    super(`Comparison model failed its ${proof} proof`);
    this.name = "MatrixProofFailure";
  }
}

// Probe-only text; a successful cutoff inserts this in thinking, not in the final answer.
const WITNESS = " Budget boundary witness.";
export const matrixProofPair = {
  left: "A library opened in Tern Bay on Monday after its roof was repaired.",
  right: "Voters in Moss Vale elected a new mayor on Thursday.",
};
export const PROBE_SYSTEM = "Before answering, think through the time, place, people and main action in each summary. "
  + "Give a JSON verdict and a short reason.";
const PROBE_SCHEMA = z.strictObject({ verdict: z.literal("NO"), reason: z.literal("Different events.") });
const { $schema: _dialect, ...probeJsonSchema } = z.toJSONSchema(PROBE_SCHEMA, { target: "draft-7" });
export const PROBE_RESPONSE_FORMAT = {
  type: "json_schema" as const, json_schema: { name: "canary_thinking_proof", strict: true, schema: probeJsonSchema },
};
export const answersProof = (reply: GenerateModelCompletionResponse) => reply.choices[0]?.finish_reason === "stop"
  && PROBE_SCHEMA.safeParse(readChatContent(reply)).success;

export async function proveMatrixThinking(input: {
  client: Client;
  actual: StreamModelCompletionRequest;
  close: string;
  probeBudget: number;
  signal: AbortSignal;
  log: StreamedReplyLog;
}) {
  const { client, actual, close, probeBudget, signal, log } = input;
  const template = { messages: actual.messages, add_generation_prompt: true };
  if (actual.chat_template_kwargs?.enable_thinking !== true || actual.reasoning_budget_tokens === undefined) {
    throw new MatrixProofFailure("study_request");
  }
  const [on, off] = await Promise.all([
    client.render({ ...template, chat_template_kwargs: actual.chat_template_kwargs }, signal),
    client.render({ ...template, chat_template_kwargs: { ...actual.chat_template_kwargs, enable_thinking: false } }, signal),
  ]);
  if (on.prompt === off.prompt || !on.prompt.includes(matrixProofPair.left) || !on.prompt.includes(matrixProofPair.right)) {
    throw new MatrixProofFailure("template");
  }
  const marker = await client.tokenize({ content: close, add_special: false, parse_special: true }, signal);
  // A user-defined token can also be recognized without parse_special. The
  // live constrained reply, not token classification, witnesses the transition.
  if (marker.tokens.length === 0) {
    throw new MatrixProofFailure("closing_marker");
  }
  // Calibrate the runtime with a fixed answer; a model's judgement or prose
  // on a study case must be scored, not mistaken for a broken reasoning control.
  const calibration: StreamModelCompletionRequest = {
    ...actual,
    messages: actual.messages.map(message => message.role === "system" ? { ...message, content: PROBE_SYSTEM } : message),
    response_format: PROBE_RESPONSE_FORMAT,
  };
  const ask = async (label: string, request: StreamModelCompletionRequest) => {
    log.note(label, "started");
    const reply = await client.stream(request, delta => log.delta(delta), signal);
    log.end();
    log.note("reply", `finish=${reply.choices[0]?.finish_reason ?? "none"} content=${reply.choices[0]?.message.content ?? ""}`);
    return reply;
  };
  const forced = await ask("proof-forced", { ...calibration,
    reasoning_budget_tokens: probeBudget, reasoning_budget_message: WITNESS });
  if (!forced.choices[0]?.message.reasoning_content?.includes(WITNESS.trim())) {
    throw new MatrixProofFailure("forced_close", "no_cutoff_witness");
  }
  if (!answersProof(forced)) throw new MatrixProofFailure("forced_close", "invalid_visible_answer");
  const standard = await ask("proof-bounded", calibration);
  if (!standard.choices[0]?.message.reasoning_content?.trim()) throw new MatrixProofFailure("study_request", "no_thinking");
  if (!answersProof(standard)) throw new MatrixProofFailure("study_request", "invalid_visible_answer");
}
