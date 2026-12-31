/** How does the engine process load the model and answer the server's commands? */
import { ServingError } from "@idhazh/serve-model-completions/failures";
import { EngineCommandSchema } from "./declare-engine-messages";
import type { EngineAnswer } from "./declare-engine-messages";
import { generateReply, templateValues } from "./generate-reply";
import { loadModel } from "./load-model";
import type { LoadedModel } from "./load-model";

let loaded: LoadedModel | null = null;

async function answer(message: unknown): Promise<EngineAnswer> {
  const command = EngineCommandSchema.parse(message);
  if (command.type === "load") {
    loaded = await loadModel(command.model, command.cache_dir, command.int8_math);
    return { type: "loaded", ...loaded.identity };
  }
  if (loaded === null) throw new Error("No model is loaded");
  if (command.type === "render") {
    const { messages, add_generation_prompt = true } = command.request;
    const prompt = loaded.tokenizer.apply_chat_template(messages, {
      tokenize: false, add_generation_prompt, ...templateValues(loaded, command.request).values,
    }) as string;
    return { type: "rendered", prompt };
  }
  if (command.type === "tokenize") {
    const { content, add_special = false } = command.request;
    return { type: "tokenized", tokens: loaded.tokenizer.encode(content, { add_special_tokens: add_special }) };
  }
  return generateReply(loaded, command.request);
}

process.on("message", message => {
  answer(message).then(
    reply => process.send!(reply),
    (error: unknown) => process.send!({
      type: "failed",
      code: error instanceof ServingError ? error.code : "BAD_REPLY",
      message: error instanceof Error ? error.message : String(error),
    } satisfies EngineAnswer),
  );
});
// The server owns this process: when it goes, so does the engine.
process.on("disconnect", () => process.exit(0));
