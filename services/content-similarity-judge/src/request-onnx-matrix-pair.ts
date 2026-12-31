/** How is one pair asked of an ONNX build, so the capture reads its reply like llama-serving's? */
import type { ServerOnnxModel } from "@idhazh/common-contracts/config-files/onnx-model";
// Relative, so the llama jobs need not install serve-onnx.
import { CompletionRequestSchema, type CompletionRequest } from "../../serve-onnx/src/declare-serving-contracts";
import type { createOnnxServingClient } from "../../serve-onnx/src/request-serving";
import { matrixMessages, matrixResponseFormat, type MatrixClient } from "./ask-matrix-pair";
import type { MatrixCase, MatrixInput } from "./declare-canary-matrix";
import { similarityBoundedReading } from "./derive-similarity-reading";

export type OnnxBuild = { id: string; model: ServerOnnxModel };

/** llama's reply limit, so both servers give a reading the same room. */
export function buildOnnxMatrixRequest(
  input: MatrixInput, { id, model }: OnnxBuild, one: Pick<MatrixCase, "left" | "right" | "reading_order">,
): CompletionRequest {
  const { reasoning } = model;
  if (!reasoning) throw new Error("The comparison needs an ONNX build that reasons");
  const maxChars = input.settings.reason_max_chars;
  const { budget_tokens } = input.settings.reasoning;
  const { limit } = similarityBoundedReading(
    { thinking_close: reasoning.close, reasoning_delimiters: [reasoning.open, reasoning.close] },
    budget_tokens, { enabled: true, max_chars: maxChars },
  );
  return CompletionRequestSchema.parse({
    model: id, messages: matrixMessages(input, one), max_tokens: limit, temperature: input.judge.judge_temperature,
    chat_template_kwargs: { enable_thinking: true }, reasoning_budget_tokens: budget_tokens,
    response_format: matrixResponseFormat(maxChars), stream: false,
  });
}

/** serve-onnx answers whole, so a reply's text reaches the capture in one piece. */
export function onnxMatrixClient(
  client: Pick<ReturnType<typeof createOnnxServingClient>, "complete">,
): MatrixClient<CompletionRequest> {
  return {
    async stream(request, onDelta, signal) {
      const reply = await client.complete(request, signal);
      const { content, reasoning_content } = reply.choices[0].message;
      onDelta({ reasoning_content: reasoning_content ?? undefined, content });
      return reply;
    },
  };
}
