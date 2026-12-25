/** How does the verified local FP32 export produce a text vector on the native CPU? */
import type { PretrainedConfig, Tensor } from "@huggingface/transformers";
import type { EncoderPreset } from "./declare-encoder-contracts";
import { verifyEncoderAssets } from "./verify-encoder-assets";

export interface EncoderModel {
  tokenize(text: string): { tokens: number; forward: () => Promise<number[]> };
  close(): Promise<void>;
}

function readTokenPolicy(config: PretrainedConfig, tokenizerPad: number, dimensions: number) {
  const { text_config: text, image_token_id, audio_token_id, video_token_id } = config as PretrainedConfig & {
    text_config?: { vocab_size?: unknown; pad_token_id?: unknown; embedding_dim?: unknown };
    image_token_id?: unknown;
    audio_token_id?: unknown;
    video_token_id?: unknown;
  };
  const vocabSize = text?.vocab_size;
  if (typeof vocabSize !== "number" || !Number.isSafeInteger(vocabSize) || vocabSize <= 0 ||
      text?.pad_token_id !== tokenizerPad || text?.embedding_dim !== dimensions) {
    throw new Error("Invalid encoder text configuration");
  }
  const ids = [tokenizerPad, image_token_id, audio_token_id, video_token_id].map(id => {
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 0 || id >= vocabSize) {
      throw new Error("Invalid encoder token ID");
    }
    return BigInt(id);
  });
  if (new Set(ids).size !== ids.length) throw new Error("Encoder token IDs overlap");
  return { vocab: BigInt(vocabSize), pad: ids[0]!, media: new Set(ids.slice(1)) };
}

function prepareTokenFeed(inputIds: Tensor, attentionMask: Tensor, policy: ReturnType<typeof readTokenPolicy>): number {
  const ids = inputIds.data;
  const mask = attentionMask.data;
  if (!(ids instanceof BigInt64Array) || !(mask instanceof BigInt64Array) ||
      inputIds.dims.length !== 2 || attentionMask.dims.length !== 2 ||
      inputIds.dims[0] !== 1 || attentionMask.dims[0] !== 1 ||
      inputIds.dims[1] !== ids.length || attentionMask.dims[1] !== ids.length || mask.length !== ids.length) {
    throw new Error("Invalid encoder token feed");
  }
  let tokens = 0;
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i]!;
    const bit = mask[i]!;
    if (id < 0n || id >= policy.vocab || (bit !== 0n && bit !== 1n)) {
      throw new Error("Invalid encoder token feed");
    }
    if (bit === 1n) tokens++;
  }
  if (tokens === 0) throw new Error("Empty encoder token feed");

  // The model wrapper treats these IDs as media placeholders even with the media encoders disabled.
  for (let i = 0; i < ids.length; i++) {
    if (policy.media.has(ids[i]!)) ids[i] = policy.pad;
  }
  return tokens;
}

function readVector(embedding: Tensor, dimensions: number): number[] {
  if (embedding.type !== "float32" || embedding.dims.length !== 2 ||
      embedding.dims[0] !== 1 || embedding.dims[1] !== dimensions) {
    throw new Error("Invalid sentence embedding shape");
  }
  const vector = embedding.normalize_(2, -1).data;
  if (!(vector instanceof Float32Array) || vector.length !== dimensions ||
      !vector.every(Number.isFinite) || !vector.some(value => value !== 0)) {
    throw new Error("Invalid sentence embedding values");
  }
  return Array.from(vector);
}

export async function loadEncoderModel(preset: EncoderPreset, assets: string): Promise<EncoderModel> {
  const required = preset.runtime_versions;
  if (!Bun.semver.satisfies(Bun.version, required.bun)) throw new Error("Bun does not meet the encoder preset");
  const root = await verifyEncoderAssets(preset, assets);

  const { AutoConfig, AutoTokenizer, AutoModel, env, LogLevel } = await import("@huggingface/transformers")
    .catch(() => { throw new Error("The native encoder runtime could not be loaded"); });
  if (!Bun.semver.satisfies(env.version, required.transformers_js) ||
      !Bun.semver.satisfies(env.backends.onnx.versions?.node ?? "", required.onnxruntime_node) ||
      !env.backends.onnx.getSupportedDevices?.().includes("cpu")) {
    throw new Error("The native CPU runtime does not meet the encoder preset");
  }
  env.logLevel = LogLevel.NONE;
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = "";
  env.useFSCache = false;
  env.useBrowserCache = false;
  env.useCustomCache = false;

  const local = { local_files_only: true, revision: preset.revision };
  try {
    const config = await AutoConfig.from_pretrained(root, local);
    if (config.model_type !== "embedding_gemma2") throw new Error("Unexpected encoder model type");
    Object.assign(config, { vision_config: null, audio_config: null });
    const tokenizer = await AutoTokenizer.from_pretrained(root, local);
    const policy = readTokenPolicy(config, tokenizer.pad_token_id, preset.dimensions);
    const model = await AutoModel.from_pretrained(root, {
      ...local, config, device: "cpu", dtype: "fp32", subfolder: "onnx", model_file_name: "model",
      // The Node backend opens the single external weight file beside the graph directly from disk.
      use_external_data_format: true,
      session_options: { executionProviders: ["cpu"], intraOpNumThreads: preset.threads, logSeverityLevel: 4 },
    });
    let closing: Promise<void> | undefined;
    return {
      tokenize(text) {
        if (closing) throw new Error("The encoder model is closed");
        try {
          const { input_ids, attention_mask } = tokenizer(preset.prefix + text, {
            add_special_tokens: true, padding: false, truncation: false, return_token_type_ids: false,
          });
          const tokens = prepareTokenFeed(input_ids, attention_mask, policy);
          let used = false;
          return {
            tokens,
            async forward() {
              if (closing || used || input_ids.size > preset.max_tokens) {
                throw new Error("Encoder input is not eligible for a forward pass");
              }
              used = true;
              try {
                const output = await model({ input_ids, attention_mask });
                return readVector(output.sentence_embedding, preset.dimensions);
              } catch {
                throw new Error("The encoder forward pass failed");
              }
            },
          };
        } catch {
          throw new Error("Encoder tokenization failed");
        }
      },
      close() {
        return closing ??= model.dispose().then(
          () => undefined,
          () => { throw new Error("The encoder model could not be closed"); },
        );
      },
    };
  } catch {
    throw new Error("The verified encoder model could not be loaded");
  }
}
