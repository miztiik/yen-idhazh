/** How is one ONNX model's engine process started, and how does each of its answers read as a reply? */
import type { ServerOnnxModel } from "@idhazh/common-contracts/config-files/onnx-model";
import { startEngineProcess } from "@idhazh/serve-model-completions/engine-process";
import { ServingError } from "@idhazh/serve-model-completions/failures";
import { fileURLToPath } from "node:url";
import { EngineAnswerSchema } from "./declare-engine-messages";
import type { EngineAnswer, EngineCommand, GeneratedAnswer, LoadedAnswer } from "./declare-engine-messages";
import { CompletionResponseSchema } from "./declare-serving-contracts";
import type {
  CompletionRequest, CompletionResponse, RenderRequest, TokenizeRequest,
} from "./declare-serving-contracts";
import { reportCompletion, reportModelLoaded } from "./report-serving-events";

const ENGINE_PROCESS = fileURLToPath(new URL("./run-engine-process.ts", import.meta.url));

export function readCompletion(answer: GeneratedAnswer, input: { model: string; maxReplyBytes: number }): CompletionResponse {
  const { content, reasoning_content, prompt_tokens, completion_tokens, prompt_ms, predicted_ms } = answer;
  if (Buffer.byteLength(content) + Buffer.byteLength(reasoning_content ?? "") > input.maxReplyBytes) {
    throw new ServingError("BAD_REPLY");
  }
  return CompletionResponseSchema.parse({
    model: input.model,
    choices: [{
      index: 0, finish_reason: answer.finish_reason,
      message: { role: "assistant", content, reasoning_content },
    }],
    usage: {
      prompt_tokens, completion_tokens, total_tokens: prompt_tokens + completion_tokens,
      completion_tokens_details: { reasoning_tokens: answer.reasoning_tokens },
    },
    timings: {
      prompt_n: prompt_tokens,
      prompt_ms,
      prompt_per_second: prompt_ms > 0 ? prompt_tokens * 1000 / prompt_ms : null,
      predicted_n: completion_tokens,
      predicted_ms,
      predicted_per_second: predicted_ms > 0 && completion_tokens > 1
        ? (completion_tokens - 1) * 1000 / predicted_ms : null,
    },
  });
}

export async function startEngine(input: {
  id: string; model: ServerOnnxModel; cacheDir: string; int8Math: boolean; maxReplyBytes: number;
  signal: AbortSignal; engineProcess?: string;
}) {
  const { id, model, cacheDir, int8Math, maxReplyBytes, engineProcess = ENGINE_PROCESS } = input;
  let identity: LoadedAnswer | undefined;
  const load: EngineCommand = { type: "load", model, cache_dir: cacheDir, int8_math: int8Math };
  const engine = await startEngineProcess({
    model: id, script: engineProcess, load, signal: input.signal,
    parseAnswer: message => EngineAnswerSchema.parse(message),
    confirmLoaded(answer) {
      if (answer.type !== "loaded") throw new Error(answer.type === "failed" ? answer.message : "no load answer");
      identity = answer;
      reportModelLoaded({ model: id, revision: answer.revision, files: answer.files });
    },
  });

  async function ask<Type extends EngineAnswer["type"]>(command: EngineCommand, type: Type, signal: AbortSignal) {
    const answer = await engine.ask(command, signal);
    if (answer.type === "failed") throw new ServingError(answer.code);
    if (answer.type !== type) throw new ServingError("BAD_REPLY");
    return answer as Extract<EngineAnswer, { type: Type }>;
  }

  return {
    identity: () => identity!,
    async complete(request: CompletionRequest, signal: AbortSignal) {
      const answer = await ask({ type: "generate", request }, "generated", signal);
      const reply = readCompletion(answer, { model: id, maxReplyBytes });
      reportCompletion({ model: id, finish_reason: reply.choices[0].finish_reason, usage: reply.usage, timings: reply.timings });
      return reply;
    },
    async render(request: RenderRequest, signal: AbortSignal) {
      return { prompt: (await ask({ type: "render", request }, "rendered", signal)).prompt };
    },
    async tokenize(request: TokenizeRequest, signal: AbortSignal) {
      return { tokens: (await ask({ type: "tokenize", request }, "tokenized", signal)).tokens };
    },
    peakMemoryBytes: engine.peakMemoryBytes,
    stop: engine.stop,
  };
}
export type Engine = Awaited<ReturnType<typeof startEngine>>;
