/** How does a text become the unit vector the committed search vectors are compared with, outside the site? */
import type { Embed } from "./check-answer";
import type { ModelRuntimeEnv } from "./load-chat-model";

/**
 * Mean pooling over the last hidden state, then length one, as the search encoder that wrote the
 * committed vectors does. `modelPath` is a directory holding the int8 ONNX file and tokenizer.
 */
export async function loadSentenceEncoder(
  modelPath: string, maxTokens: number, prepare: (env: ModelRuntimeEnv) => void,
): Promise<Embed> {
  const { AutoModel, AutoTokenizer, env, mean_pooling } = await import("@huggingface/transformers");
  prepare(env);
  const tokenizer = await AutoTokenizer.from_pretrained(modelPath, { local_files_only: true });
  const model = await AutoModel.from_pretrained(modelPath, { local_files_only: true, dtype: "q8" });
  return async text => {
    const inputs = tokenizer(text, { truncation: true, max_length: maxTokens });
    const { last_hidden_state } = await model(inputs);
    return Array.from(mean_pooling(last_hidden_state, inputs.attention_mask).normalize_(2, -1).data as Float32Array);
  };
}
