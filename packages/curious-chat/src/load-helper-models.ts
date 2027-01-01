/** How are the reranker and the verifier loaded, and what does each score? */
import type { Helper } from "./declare-chat-models";
import type { ModelRuntimeEnv } from "./load-chat-model";

/** A model file of a helper: an ONNX build of a sequence classifier. */
export type HelperModel = Pick<Helper, "repo" | "dtype" | "max_tokens">;

/** The probability a premise entails a hypothesis, and that it contradicts it. */
export interface Entailment {
  entail: number;
  contradict: number;
}

export interface Judges {
  /** The repositories loaded, for the record. */
  models: { reranker: string; verifier: string };
  /** Processor threads they run on; absent outside a browser. */
  threads?: number;
  /** The relevance logit of each passage to the query. */
  relevance(query: string, passages: readonly string[]): Promise<number[]>;
  entailment(pairs: readonly (readonly [premise: string, hypothesis: string])[]): Promise<Entailment[]>;
}

// Pairs scored in one run, so a long list never holds every input at once; a stop is checked between runs.
export const BATCH = 8;

const softmax = (logits: readonly number[]) => {
  const top = Math.max(...logits);
  const powers = logits.map(value => Math.exp(value - top));
  const sum = powers.reduce((total, value) => total + value, 0);
  return powers.map(value => value / sum);
};

async function loadClassifier(helper: HelperModel, device: "wasm" | "cpu") {
  const { AutoModelForSequenceClassification, AutoTokenizer } = await import("@huggingface/transformers");
  const tokenizer = await AutoTokenizer.from_pretrained(helper.repo);
  const model = await AutoModelForSequenceClassification.from_pretrained(helper.repo, { device, dtype: helper.dtype });
  const labels: Record<string, string> = (model.config as { id2label?: Record<string, string> }).id2label ?? {};
  async function score(pairs: readonly (readonly [string, string])[]): Promise<number[][]> {
    const rows: number[][] = [];
    for (let at = 0; at < pairs.length; at += BATCH) {
      const batch = pairs.slice(at, at + BATCH);
      const inputs = tokenizer(batch.map(pair => pair[0]), {
        text_pair: batch.map(pair => pair[1]), padding: true, truncation: true, max_length: helper.max_tokens,
      });
      const { logits } = await model(inputs);
      const [count, width] = logits.dims as [number, number];
      for (let row = 0; row < count; row += 1) {
        rows.push(Array.from(logits.data.slice(row * width, (row + 1) * width) as Float32Array));
      }
    }
    return rows;
  }
  return { score, labels };
}

/** `prepare` sets the library's settings before anything is read, as for the chat model. */
export async function loadJudges(
  { reranker, verifier }: { reranker: HelperModel; verifier: HelperModel }, device: "wasm" | "cpu",
  prepare: (env: ModelRuntimeEnv) => void | Promise<void>,
): Promise<Judges> {
  const { env } = await import("@huggingface/transformers");
  await prepare(env);
  const ranker = await loadClassifier(reranker, device);
  const checker = await loadClassifier(verifier, device);
  const labelled = (name: string) => {
    const found = Object.entries(checker.labels).find(([, label]) => label.toLowerCase() === name)?.[0];
    if (found === undefined) throw new Error(`${verifier.repo} has no ${name} label`);
    return Number(found);
  };
  const entail = labelled("entailment");
  const contradict = labelled("contradiction");
  return {
    models: { reranker: reranker.repo, verifier: verifier.repo },
    async relevance(query, passages) {
      return (await ranker.score(passages.map(passage => [query, passage] as const))).map(row => row[0]!);
    },
    async entailment(pairs) {
      return (await checker.score(pairs)).map(row => {
        const odds = softmax(row);
        return { entail: odds[entail]!, contradict: odds[contradict]! };
      });
    },
  };
}
