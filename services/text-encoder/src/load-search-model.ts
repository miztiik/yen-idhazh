/** How does the verified int8 MiniLM turn one text into a unit vector on one native CPU thread? */
import { posix } from "node:path";
import type { PretrainedModelOptions, Tensor } from "@huggingface/transformers";
import {
  SEARCH_DIMENSIONS, SEARCH_MIN_TOKENS, SEARCH_NORMALIZATION, SEARCH_POOLING, SearchIdentitySchema,
} from "./declare-search-contracts";
import type { SearchIdentity, SearchSettings } from "./declare-search-contracts";
import type { SearchConfig } from "./load-search-config";

export interface PreparedSearchText {
  // The token ids the model reads for this text, [CLS] and [SEP] included.
  readonly ids: readonly number[];
  forward(): Promise<number[]>;
}

export interface SearchModel {
  readonly identity: SearchIdentity;
  // The largest token cap a request may name.
  readonly capacity: number;
  tokenize(text: string, maxTokens: number): PreparedSearchText;
  close(): Promise<void>;
}

// The library reads this exact file name; the committed config must name the same file.
const LIBRARY_TOKENIZER_FILE = "tokenizer.json";

// Contract, not configuration. Float addition is not associative, so the thread count picks the order
// partial sums accumulate in; the graph level is the one setting, and it is the arithmetic the committed vectors used.
export function searchSessionOptions(
  level: SearchSettings["graph_optimization_level"],
): NonNullable<PretrainedModelOptions["session_options"]> {
  return {
    executionProviders: ["cpu"], intraOpNumThreads: 1, interOpNumThreads: 1,
    executionMode: "sequential", graphOptimizationLevel: level, logSeverityLevel: 4,
  };
}

// The library's truncation slices to the cap and drops the closing [SEP] that every committed vector's tokens end with.
function restoreSeparator(ids: BigInt64Array, separator: bigint, maxTokens: number) {
  const last = ids.length - 1;
  if (ids[last] === separator) return;
  if (ids.length !== maxTokens) throw new Error("Search tokens do not end in the separator");
  ids[last] = separator;
}

export async function loadSearchModel(config: SearchConfig): Promise<SearchModel> {
  const { settings, model: files } = config;
  if (files.tokenizerFile !== LIBRARY_TOKENIZER_FILE) throw new Error("The search tokenizer file is not the one the library reads");
  const { AutoModel, AutoTokenizer, env, LogLevel, mean_pooling } = await import("@huggingface/transformers")
    .catch(() => { throw new Error("The native search runtime could not be loaded"); });
  env.logLevel = LogLevel.NONE;
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = "";
  env.useFSCache = false;
  env.useBrowserCache = false;
  env.useCustomCache = false;

  const local = { local_files_only: true };
  try {
    const identity = SearchIdentitySchema.parse({
      model_id: files.id, dimensions: SEARCH_DIMENSIONS, pooling: SEARCH_POOLING, normalization: SEARCH_NORMALIZATION,
      weights_sha256: files.weightsSha256, graph_optimization_level: settings.graph_optimization_level,
      runtime_versions: {
        bun: Bun.version, transformers_js: env.version, onnxruntime_node: env.backends.onnx.versions?.node,
      },
    });
    const tokenizer = await AutoTokenizer.from_pretrained(files.directory, local);
    const separator = BigInt(tokenizer.sep_token_id);
    // The library lowers a request's cap to the tokenizer's own length limit, which must not be below the model's.
    if (!(tokenizer.model_max_length >= files.capacity)) throw new Error("Invalid search tokenizer");
    // The file name, not a precision, selects the graph: the config names the file the digests verified.
    const model = await AutoModel.from_pretrained(files.directory, {
      ...local, device: "cpu", dtype: "fp32",
      subfolder: posix.dirname(files.modelFile), model_file_name: posix.basename(files.modelFile, ".onnx"),
      session_options: searchSessionOptions(settings.graph_optimization_level),
    });

    const readVector = (hidden: Tensor, mask: Tensor): number[] => {
      if (hidden.type !== "float32" || hidden.dims.length !== 3 || hidden.dims[0] !== 1
        || hidden.dims[2] !== SEARCH_DIMENSIONS) throw new Error("Invalid search hidden state shape");
      const vector = mean_pooling(hidden, mask).normalize_(2, -1).data;
      if (!(vector instanceof Float32Array) || vector.length !== SEARCH_DIMENSIONS
        || !vector.every(Number.isFinite) || !vector.some(value => value !== 0)) {
        throw new Error("Invalid search vector values");
      }
      return Array.from(vector);
    };
    let closing: Promise<void> | undefined;
    return {
      identity, capacity: files.capacity,
      tokenize(text, maxTokens) {
        if (closing) throw new Error("The search model is closed");
        if (!Number.isInteger(maxTokens) || maxTokens < SEARCH_MIN_TOKENS || maxTokens > files.capacity) {
          throw new RangeError("The token cap is outside what the model can read");
        }
        try {
          const { input_ids, attention_mask } = tokenizer(text, {
            add_special_tokens: true, padding: false, truncation: true, max_length: maxTokens,
            return_token_type_ids: false,
          });
          const ids = input_ids.data;
          if (!(ids instanceof BigInt64Array) || input_ids.dims.length !== 2 || input_ids.dims[0] !== 1
            || ids.length < 2 || ids.length > maxTokens) throw new Error("Invalid search token feed");
          restoreSeparator(ids, separator, maxTokens);
          let used = false;
          return {
            ids: Array.from(ids, Number),
            async forward() {
              if (closing || used) throw new Error("Search input is not eligible for a forward pass");
              used = true;
              try {
                const output = await model({ input_ids, attention_mask });
                return readVector(output.last_hidden_state, attention_mask);
              } catch {
                throw new Error("The search forward pass failed");
              }
            },
          };
        } catch {
          throw new Error("Search tokenization failed");
        }
      },
      close() {
        return closing ??= model.dispose().then(
          () => undefined,
          () => { throw new Error("The search model could not be closed"); },
        );
      },
    };
  } catch {
    throw new Error("The verified search model could not be loaded");
  }
}
