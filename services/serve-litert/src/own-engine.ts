/** How is one LiteRT model's engine process started and asked for a completion? */
import { startEngineProcess } from "@idhazh/serve-model-completions/engine-process";
import { fileURLToPath } from "node:url";
import { EngineAnswerSchema } from "./declare-engine-messages";
import type { EngineCommand } from "./declare-engine-messages";
import type { CompletionRequest, SmallModel } from "./declare-serving-contracts";
import { readEngineAnswer } from "./read-engine-reply";

const ENGINE_PROCESS = fileURLToPath(new URL("./run-engine-process.ts", import.meta.url));

export async function startEngine(input: {
  model: SmallModel; library: string; weights: string; maxReplyBytes: number; signal: AbortSignal;
  engineProcess?: string;
}) {
  const { model, library, weights, maxReplyBytes, engineProcess = ENGINE_PROCESS } = input;
  const load: EngineCommand = {
    type: "load", library, weights, context_tokens: model.context_tokens, cpu_threads: model.cpu_threads,
  };
  const engine = await startEngineProcess({
    model: model.id, script: engineProcess, load, signal: input.signal,
    parseAnswer: message => EngineAnswerSchema.parse(message),
    confirmLoaded(answer) {
      if (answer.type !== "loaded") throw new Error(answer.type === "failed" ? answer.message : "no load answer");
    },
  });

  return {
    async complete(request: CompletionRequest, signal: AbortSignal) {
      const command: EngineCommand = { type: "generate", request };
      const answer = await engine.ask(command, signal);
      return readEngineAnswer(answer, { model: model.id, maxTokens: request.max_tokens, maxReplyBytes });
    },
    peakMemoryBytes: engine.peakMemoryBytes,
    stop: engine.stop,
  };
}
