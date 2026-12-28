/** Did the loaded model actually open and close bounded thinking before a structured answer? */
import type { GenerateModelCompletionRequest, GenerateModelCompletionResponse } from "@idhazh/llama-serving/contracts";
import { z } from "zod";
import type { openSimilarityEvaluationServing } from "./capture-similarity-evaluation";
import type { MatrixResult } from "./declare-canary-matrix";
import { readChatVerdict } from "./read-chat-verdict";

type Client = Awaited<ReturnType<typeof openSimilarityEvaluationServing>>["client"];
type FailedProof = Exclude<MatrixResult["proof"], "not_run" | "proved">;

export class MatrixProofFailure extends Error {
  constructor(readonly proof: FailedProof, readonly check: string = proof) {
    super(`Comparison model failed its ${proof} proof`);
    this.name = "MatrixProofFailure";
  }
}

// Probe-only text; a successful cutoff inserts this in thinking, not in the final answer.
const WITNESS = " Budget boundary witness.";
const PROBE = {
  left: "A library opened in Tern Bay on Monday after its roof was repaired.",
  right: "Voters in Moss Vale elected a new mayor on Thursday.",
};
const PROBE_SYSTEM = "Before answering, think through the time, place, people and main action in each summary. "
  + "Give a JSON verdict and a short reason.";
const PROBE_REASON = "Different events.";
const PROBE_SCHEMA = z.strictObject({ verdict: z.literal("NO"), reason: z.literal(PROBE_REASON) });
const { $schema: _dialect, ...probeJsonSchema } = z.toJSONSchema(PROBE_SCHEMA, { target: "draft-7" });

export const matrixProofPair = PROBE;

function isExplainedNo(reply: GenerateModelCompletionResponse, explanation: MatrixResult["explanation"]) {
  const { verdict, reason } = readChatVerdict(reply, explanation);
  return verdict === "NO" && reason === PROBE_REASON;
}

export async function proveMatrixThinking(input: {
  client: Client;
  actual: GenerateModelCompletionRequest;
  close: string;
  explanation: MatrixResult["explanation"];
  probeBudget: number;
  signal: AbortSignal;
}) {
  const { client, actual, close, explanation, probeBudget, signal } = input;
  const template = { messages: actual.messages, add_generation_prompt: true };
  if (actual.chat_template_kwargs?.enable_thinking !== true || actual.reasoning_budget_tokens === undefined) {
    throw new MatrixProofFailure("study_request");
  }
  const [on, off] = await Promise.all([
    client.render({ ...template, chat_template_kwargs: actual.chat_template_kwargs }, signal),
    client.render({ ...template, chat_template_kwargs: { ...actual.chat_template_kwargs, enable_thinking: false } }, signal),
  ]);
  if (on.prompt === off.prompt || !on.prompt.includes(PROBE.left) || !on.prompt.includes(PROBE.right)) {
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
  const calibration: GenerateModelCompletionRequest = {
    ...actual,
    messages: actual.messages.map(message => message.role === "system" ? { ...message, content: PROBE_SYSTEM } : message),
    response_format: { type: "json_schema", json_schema: {
      name: "canary_thinking_proof", strict: true, schema: probeJsonSchema,
    } },
  };
  const forced = await client.complete({
    ...calibration,
    reasoning_budget_tokens: probeBudget, reasoning_budget_message: WITNESS,
  }, signal);
  if (!forced.choices[0]?.message.reasoning_content?.includes(WITNESS.trim())) {
    throw new MatrixProofFailure("forced_close", "no_cutoff_witness");
  }
  if (!isExplainedNo(forced, explanation)) throw new MatrixProofFailure("forced_close", "invalid_visible_answer");
  const standard = await client.complete(calibration, signal);
  if (!standard.choices[0]?.message.reasoning_content?.trim()) throw new MatrixProofFailure("study_request", "no_thinking");
  if (!isExplainedNo(standard, explanation)) throw new MatrixProofFailure("study_request", "invalid_visible_answer");
}
