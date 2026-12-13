/** How does a verified local CPU ONNX sequence classifier score bidirectional story pairs? */
import { createReadStream } from "node:fs";
import { lstat } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { PretrainedConfig, Tensor } from "@huggingface/transformers";
import type { VerifierIdentity, VerifierPreset } from "./declare-verifier-contracts";
import { REQUIRED_VERIFIER_ASSETS } from "./declare-verifier-contracts";
import {
  checkAssetContents,
  EncoderAssetError,
  isMissingPath,
  requireAssetDirectory,
} from "./verify-encoder-assets";

export type VerifierDirectionScores =
  | { kind: "nli_3way"; contradiction: number; entailment: number; neutral: number }
  | { kind: "binary"; sameProbability: number };

export interface VerifierSequenceScore {
  tokens: number;
  forward: () => Promise<VerifierDirectionScores>;
}

export interface VerifierModel {
  readonly preset: VerifierPreset;
  readonly identity: VerifierIdentity;
  scorePair(first: string, second: string): VerifierSequenceScore;
  close(): Promise<void>;
}

export async function verifyVerifierAssets(preset: VerifierPreset, assets: string): Promise<string> {
  const paths = new Set(preset.assets.map(asset => asset.path));
  if (paths.size !== preset.assets.length || !REQUIRED_VERIFIER_ASSETS.every(path => paths.has(path))) {
    throw new EncoderAssetError("ASSETS_INVALID");
  }
  const root = resolve(assets);
  try {
    await requireAssetDirectory(root);
  } catch (error) {
    throw new EncoderAssetError(isMissingPath(error) ? "ASSETS_MISSING" : "ASSETS_INVALID");
  }
  try {
    await requireAssetDirectory(join(root, "onnx"));
    for (const asset of preset.assets) {
      const file = join(root, asset.path);
      const info = await lstat(file);
      if (!info.isFile() || info.size !== asset.bytes) throw new EncoderAssetError("ASSETS_INVALID");
      const check = checkAssetContents(asset);
      for await (const chunk of createReadStream(file)) check.update(chunk);
      check.finish();
    }
  } catch {
    throw new EncoderAssetError("ASSETS_INVALID");
  }
  return root;
}

function softmax(logits: readonly number[]): number[] {
  const maxLogit = Math.max(...logits);
  const exps = logits.map(value => Math.exp(value - maxLogit));
  const total = exps.reduce((sum, value) => sum + value, 0);
  if (!Number.isFinite(total) || total <= 0) throw new Error("Invalid verifier softmax normalization");
  return exps.map(value => value / total);
}

function sigmoid(logit: number): number {
  return logit >= 0 ? 1 / (1 + Math.exp(-logit)) : Math.exp(logit) / (1 + Math.exp(logit));
}

function validateConfigLabels(config: PretrainedConfig, preset: VerifierPreset): void {
  if (preset.head_kind !== "nli_3way") return;
  const indices = preset.label_indices;
  if (indices === null) throw new Error("Missing NLI label_indices");
  const rawMap = (config as PretrainedConfig & { id2label?: Record<string, unknown> }).id2label;
  if (!rawMap || typeof rawMap !== "object") return;
  for (const [label, index] of Object.entries(indices) as [keyof typeof indices, number][]) {
    const declared = rawMap[String(index)];
    if (typeof declared !== "string" || !declared.toLowerCase().includes(label)) {
      throw new Error(`Verifier id2label[${index}] does not match ${label}`);
    }
  }
}

function readSequenceTokenFeed(inputIds: Tensor, attentionMask: Tensor, vocabSize: number): number {
  const ids = inputIds.data;
  const mask = attentionMask.data;
  if (
    !(ids instanceof BigInt64Array)
    || !(mask instanceof BigInt64Array)
    || inputIds.dims.length !== 2
    || attentionMask.dims.length !== 2
    || inputIds.dims[0] !== 1
    || attentionMask.dims[0] !== 1
    || inputIds.dims[1] !== ids.length
    || attentionMask.dims[1] !== ids.length
  ) {
    throw new Error("Invalid verifier token feed");
  }
  const limit = BigInt(vocabSize);
  let tokens = 0;
  for (let index = 0; index < ids.length; index++) {
    const id = ids[index]!;
    const bit = mask[index]!;
    if (id < 0n || id >= limit || (bit !== 0n && bit !== 1n)) {
      throw new Error("Invalid verifier token feed");
    }
    if (bit === 1n) tokens++;
  }
  if (tokens === 0) throw new Error("Empty verifier token feed");
  return tokens;
}

function decodeLogits(logitsTensor: Tensor, preset: VerifierPreset): VerifierDirectionScores {
  if (logitsTensor.type !== "float32" || logitsTensor.dims.length !== 2 || logitsTensor.dims[0] !== 1) {
    throw new Error("Invalid verifier logits tensor shape");
  }
  const raw = logitsTensor.data;
  if (!(raw instanceof Float32Array) || !raw.every(Number.isFinite)) {
    throw new Error("Invalid verifier logits values");
  }
  if (preset.head_kind === "nli_3way") {
    if (raw.length !== 3 || preset.label_indices === null) {
      throw new Error("Expected 3-way NLI logits");
    }
    const probs = softmax(Array.from(raw));
    return {
      kind: "nli_3way",
      contradiction: probs[preset.label_indices.contradiction]!,
      entailment: probs[preset.label_indices.entailment]!,
      neutral: probs[preset.label_indices.neutral]!,
    };
  }
  if (preset.head_kind === "binary_2way") {
    if (raw.length !== 2) throw new Error("Expected 2-way binary logits");
    const probs = softmax([raw[0]!, raw[1]!]);
    return { kind: "binary", sameProbability: probs[1]! };
  }
  if (raw.length !== 1) throw new Error("Expected single-logit reranker output");
  return { kind: "binary", sameProbability: sigmoid(raw[0]!) };
}

export async function loadVerifierModel(
  preset: VerifierPreset,
  identity: VerifierIdentity,
  assets: string,
): Promise<VerifierModel> {
  const versions = preset.runtime_versions;
  if (Bun.version !== versions.bun) throw new Error("Bun does not match the verifier preset");
  const root = await verifyVerifierAssets(preset, assets);

  const { AutoConfig, AutoTokenizer, AutoModelForSequenceClassification, env, LogLevel } =
    await import("@huggingface/transformers")
      .catch(() => { throw new Error("The native verifier runtime could not be loaded"); });
  if (
    env.version !== versions.transformers_js
    || env.backends.onnx.versions?.node !== versions.onnxruntime_node
    || !env.backends.onnx.getSupportedDevices?.().includes("cpu")
  ) {
    throw new Error("The native CPU runtime does not match the verifier preset");
  }
  env.logLevel = LogLevel.NONE;
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = "";
  env.useFSCache = false;
  env.useBrowserCache = false;
  env.useCustomCache = false;

  const local = { local_files_only: true, revision: preset.revision };
  const hasExternalData = preset.assets.some(asset => asset.path === "onnx/model.onnx_data");
  try {
    const config = await AutoConfig.from_pretrained(root, local);
    validateConfigLabels(config, preset);
    const vocabSize = (config as PretrainedConfig & { vocab_size?: unknown }).vocab_size;
    if (typeof vocabSize !== "number" || !Number.isSafeInteger(vocabSize) || vocabSize <= 0) {
      throw new Error("Invalid verifier vocabulary size");
    }
    const tokenizer = await AutoTokenizer.from_pretrained(root, local);
    const model = await AutoModelForSequenceClassification.from_pretrained(root, {
      ...local,
      config,
      device: "cpu",
      dtype: "fp32",
      subfolder: "onnx",
      model_file_name: "model",
      use_external_data_format: hasExternalData,
      session_options: {
        executionProviders: ["cpu"],
        intraOpNumThreads: preset.threads,
        logSeverityLevel: 4,
      },
    });
    const sessionInputNames = new Set<string>(
      (model as unknown as { sessions?: { model?: { inputNames?: string[] } } })
        .sessions?.model?.inputNames ?? [],
    );
    const acceptsTokenTypeIds = sessionInputNames.has("token_type_ids");
    let closing: Promise<void> | undefined;

    return {
      preset,
      identity,
      scorePair(first: string, second: string) {
        if (closing) throw new Error("The verifier model is closed");
        try {
          const encoded = tokenizer(first, {
            text_pair: second,
            add_special_tokens: true,
            padding: false,
            truncation: false,
            return_token_type_ids: acceptsTokenTypeIds,
          }) as { input_ids: Tensor; attention_mask: Tensor; token_type_ids?: Tensor };
          const tokens = readSequenceTokenFeed(encoded.input_ids, encoded.attention_mask, vocabSize);
          let used = false;
          return {
            tokens,
            async forward() {
              if (closing || used || encoded.input_ids.size > preset.max_tokens) {
                throw new Error("Verifier input is not eligible for a forward pass");
              }
              used = true;
              try {
                const feed: Record<string, Tensor> = {
                  input_ids: encoded.input_ids,
                  attention_mask: encoded.attention_mask,
                };
                if (acceptsTokenTypeIds && encoded.token_type_ids !== undefined) {
                  feed.token_type_ids = encoded.token_type_ids;
                }
                const output = await model(feed);
                return decodeLogits(output.logits as Tensor, preset);
              } catch {
                throw new Error("The verifier forward pass failed");
              }
            },
          };
        } catch {
          throw new Error("Verifier tokenization failed");
        }
      },
      close() {
        return closing ??= model.dispose().then(
          () => undefined,
          () => { throw new Error("The verifier model could not be closed"); },
        );
      },
    };
  } catch {
    throw new Error("The verified sequence-classification model could not be loaded");
  }
}
