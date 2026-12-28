/** How does the converted HHEM checkpoint score one source and summary? */
import { env, InferenceSession, Tensor } from "onnxruntime-node";
import { Tokenizer } from "tokenizers";
import tokenizerPackage from "tokenizers/package.json";

// Model input format: the literal pad token introduces the question, not batch padding.
const QUESTION = "<pad> Determine if the hypothesis is true given the premise?";

export interface FaithfulnessModel {
  score(source: string, summary: string): Promise<number>;
  close(): Promise<void>;
}

export function readScoringRuntime() {
  const onnxruntime = env.versions.node;
  if (!onnxruntime) throw new Error("Native ONNX runtime version is unavailable");
  return { bun: Bun.version, onnxruntime, tokenizers: tokenizerPackage.version };
}

export async function loadFaithfulnessModel(
  graph: string,
  tokenizerFile: string,
  threads: number,
): Promise<FaithfulnessModel> {
  const tokenizer = Tokenizer.fromFile(tokenizerFile);
  // ONNX Runtime warns about devices it cannot list on a CI machine; only its errors belong in the log.
  env.logLevel = "error";
  const session = await InferenceSession.create(graph, {
    executionProviders: ["cpu"], executionMode: "sequential", intraOpNumThreads: threads,
  });
  if (
    session.inputNames.length !== 2 ||
    !session.inputNames.includes("input_ids") ||
    !session.inputNames.includes("attention_mask") ||
    session.outputNames.length !== 1 ||
    session.outputNames[0] !== "logits"
  ) {
    await session.release();
    throw new Error("Unexpected faithfulness model inputs or outputs");
  }

  function tensor(values: Uint32Array): Tensor {
    return new Tensor("int64", BigInt64Array.from(values, value => BigInt(value)), [1, values.length]);
  }

  return {
    async score(source, summary) {
      const text = `${QUESTION}\n\nPremise: ${source}\n\nHypothesis: ${summary}`;
      const encoding = tokenizer.encode(text, {
        addSpecialTokens: true, padding: false, truncation: false,
      });
      const { logits } = await session.run({
        input_ids: tensor(encoding.ids),
        attention_mask: tensor(encoding.attentionMask),
      });
      if (
        logits?.type !== "float32" ||
        logits.dims.length !== 3 ||
        logits.dims[0] !== 1 ||
        logits.dims[1] !== encoding.ids.length ||
        logits.dims[2] !== 2 ||
        !(logits.data instanceof Float32Array)
      ) throw new Error("Unexpected faithfulness model output");
      // The checkpoint uses the two class logits at the first token, not every token.
      const [contradicted, supported] = logits.data;
      if (
        contradicted === undefined || !Number.isFinite(contradicted) ||
        supported === undefined || !Number.isFinite(supported)
      ) throw new Error("Invalid faithfulness model logits");
      return 1 / (1 + Math.exp(contradicted - supported));
    },
    close: () => session.release(),
  };
}
