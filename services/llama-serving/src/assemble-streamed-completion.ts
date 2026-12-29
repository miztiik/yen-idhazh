/** What one reply do the events of a streamed completion add up to? */
import {
  GenerateModelCompletionResponseSchema, ModelCompletionChunkSchema, readServingResult, ServingApiError,
  ServingStreamFailureSchema,
} from "./declare-serving-api";
import type { GenerateModelCompletionResponse, ModelCompletionChunk } from "./declare-serving-api";
import { readServingEventJson } from "./native-transport";

/** Text that arrived in one event, before the reply is whole. */
export type CompletionDelta = { reasoning_content?: string | undefined; content?: string | undefined };

export function assembleStreamedCompletion(onDelta: (delta: CompletionDelta) => void) {
  let content = "";
  let reasoning: string | null = null;
  let finish: string | null = null;
  let chosen = false;
  const held: Partial<Pick<ModelCompletionChunk, "model" | "usage" | "timings">> = {};
  const marks: Partial<Pick<ModelCompletionChunk["choices"][number]["delta"], "refusal" | "tool_calls" | "function_call">> = {};
  return {
    add(data: string) {
      const event = readServingEventJson(data);
      const failed = ServingStreamFailureSchema.safeParse(event);
      if (failed.success) {
        const { code, prompt_tokens, context_tokens } = failed.data.failure;
        throw new ServingApiError(code, prompt_tokens, context_tokens);
      }
      const chunk = readServingResult(ModelCompletionChunkSchema, event);
      if (chunk.model !== undefined) held.model = chunk.model;
      if (chunk.usage != null) held.usage = chunk.usage;
      if (chunk.timings != null) held.timings = chunk.timings;
      const [choice] = chunk.choices;
      if (!choice) return;
      chosen = true;
      finish = choice.finish_reason ?? finish;
      const { delta } = choice;
      if (delta.refusal != null) marks.refusal = delta.refusal;
      if (delta.tool_calls != null) marks.tool_calls = delta.tool_calls;
      if (delta.function_call != null) marks.function_call = delta.function_call;
      const thought = delta.reasoning_content || undefined;
      const text = delta.content || undefined;
      if (thought !== undefined) reasoning = (reasoning ?? "") + thought;
      if (text !== undefined) content += text;
      if (thought !== undefined || text !== undefined) onDelta({ reasoning_content: thought, content: text });
    },
    finish(model: string): GenerateModelCompletionResponse {
      if (!chosen || (held.model !== undefined && held.model !== model)) throw new ServingApiError("BAD_REPLY");
      return readServingResult(GenerateModelCompletionResponseSchema, {
        ...held, choices: [{
          index: 0, finish_reason: finish,
          message: { role: "assistant", content, reasoning_content: reasoning, ...marks },
        }],
      });
    },
  };
}
