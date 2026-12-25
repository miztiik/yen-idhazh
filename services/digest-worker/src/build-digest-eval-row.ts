/** Score a successful summary and record its faithfulness measurement. */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { OperationMetadata } from "@idhazh/common-contracts";
import type { Article } from "@idhazh/common-contracts/schemas/article";
import { EvalRowSchema } from "@idhazh/common-contracts/schemas/eval-row";
import type { EvalRow } from "@idhazh/common-contracts/schemas/eval-row";
import type { Summary } from "@idhazh/common-contracts/schemas/summary";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { Binding } from "@idhazh/faithfulness-scorer";
import { sampleDigestEvaluationRun } from "../../../packages/common-contracts/src/sample-digest-evaluation-run";
import { z } from "zod";
import {
  createDigestFaithfulnessScorer,
  DigestFaithfulnessUnavailable,
  readDigestEvaluationSettings,
  scoreDigestFaithfulness,
} from "./score-digest-faithfulness";
import type {
  DigestEvaluationSettings,
  DigestFaithfulnessScorer,
  DigestFaithfulnessTransport,
} from "./score-digest-faithfulness";
import { measureDigestOperations } from "./measure-digest-operations";
import { createDigestTrace } from "./record-digest-trace";

function splitWords(text: string): string[] {
  return text.match(/[A-Za-z0-9][A-Za-z0-9'.,-]*/gu) ?? [];
}

export function digestScorerVersion(input: {
  binding: z.infer<typeof Binding>;
  evaluation: DigestEvaluationSettings;
  bandThresholds: { band_high_min: number; band_medium_min: number };
}): string {
  const { binding, evaluation, bandThresholds } = input;
  const inference = createHash("sha256")
    .update(Buffer.from(binding.graph_sha256, "hex"))
    .update(Buffer.from(binding.tokenizer_sha256, "hex"))
    .update(JSON.stringify(binding.runtime), "ascii")
    .digest("hex");
  return [
    `hhem-2.1-open@${binding.revision.slice(0, 8)}`,
    `weights-${binding.weights_sha256.slice(0, 8)}`,
    `inference-${inference.slice(0, 8)}`,
    "metrics-6",
    `window=${evaluation.chunk_words}/${evaluation.chunk_overlap_words}/anchored`,
    `bands=${roundToEven(bandThresholds.band_high_min, 2).toFixed(2)}/${roundToEven(bandThresholds.band_medium_min, 2).toFixed(2)}`,
  ].join(";");
}

export const DigestEvaluationPolicySchema = z.object({
  evaluation_enabled: z.boolean().default(true),
  sample_rate: z.number().gt(0).max(1).default(1),
});
type DigestEvaluationPolicy = z.infer<typeof DigestEvaluationPolicySchema>;

export function shouldScoreDigestRun(
  { evaluation_enabled, sample_rate }: DigestEvaluationPolicy, runId: string, requested: boolean,
): boolean {
  return requested && evaluation_enabled && sampleDigestEvaluationRun(runId, sample_rate);
}

export async function prepareDigestScoring(input: {
  root: string;
  observability: DigestEvaluationPolicy;
  runId: string;
  requested: boolean;
  rawBinding: string | undefined;
  operation?: OperationMetadata;
  onUnmeasuredScore?: () => void;
  observations?: ReturnType<typeof measureDigestOperations>;
  trace?: ReturnType<typeof createDigestTrace>;
  transport?: DigestFaithfulnessTransport;
}) {
  const config = await readDigestEvaluationConfig(input.root);
  if (!shouldScoreDigestRun(input.observability, input.runId, input.requested)) return undefined;
  if (input.rawBinding === undefined) {
    writeEventLine({ event: "digest_faithfulness_unavailable", reason: "missing_binding" });
    return undefined;
  }
  const scorer = await createDigestFaithfulnessScorer(
    input.root, input.rawBinding, input.operation, input.onUnmeasuredScore, input.observations, input.trace, input.transport,
  );
  if (scorer === undefined) throw new Error("Digest faithfulness scorer is missing its verified binding");
  return { scorer, ...config, scorerVersion: digestScorerVersion({ binding: Binding.parse(JSON.parse(input.rawBinding)), ...config }) };
}

function roundToEven(value: number, places: number): number {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  const bits = view.getBigUint64(0);
  const negative = (bits >> 63n) !== 0n;
  const exponent = Number((bits >> 52n) & 0x7ffn);
  const fraction = bits & ((1n << 52n) - 1n);
  const significand = exponent === 0 ? fraction : (1n << 52n) | fraction;
  const binaryExponent = exponent === 0 ? -1074 : exponent - 1023 - 52;
  const scale = 10n ** BigInt(places);
  let numerator = significand * scale;
  let denominator = 1n;
  if (binaryExponent >= 0) numerator <<= BigInt(binaryExponent);
  else denominator <<= BigInt(-binaryExponent);
  let quotient = numerator / denominator;
  const remainder = numerator % denominator;
  if (
    remainder * 2n > denominator
    || (remainder * 2n === denominator && quotient % 2n === 1n)
  ) quotient += 1n;
  const rounded = Number(quotient) / Number(scale);
  return negative ? -rounded : rounded;
}

function confidenceBand(score: number, settings: {
  band_high_min: number;
  band_medium_min: number;
}): "high" | "medium" | "low" {
  if (score >= settings.band_high_min) return "high";
  if (score >= settings.band_medium_min) return "medium";
  return "low";
}

export async function buildDigestEvalRow(input: {
  article: Article;
  summary: Summary;
  fullText: string;
  date: string;
  runId: string;
  scorer: DigestFaithfulnessScorer;
  scorerVersion: string;
  evaluation: DigestEvaluationSettings;
  bandThresholds: { band_high_min: number; band_medium_min: number };
  signal: AbortSignal;
}): Promise<EvalRow | undefined> {
  const { summary } = input;
  if (summary.status !== "ok" || summary.summary === null) {
    throw new Error("Digest evaluation requires a successful summary");
  }
  const sourceText = input.article.text ?? "";
  const started = performance.now();
  let scores: readonly [number, number];
  try {
    scores = await scoreDigestFaithfulness({
      scorer: input.scorer,
      seenText: sourceText,
      fullText: input.fullText,
      summaryText: summary.summary,
      settings: input.evaluation,
      signal: input.signal,
      itemId: input.article.item_id,
    });
  } catch (error) {
    input.signal.throwIfAborted();
    if (error instanceof DigestFaithfulnessUnavailable) {
      writeEventLine({ event: "digest_faithfulness_unavailable", item_id: input.article.item_id });
      return undefined;
    }
    throw error;
  }
  const scoreMs = Math.trunc(performance.now() - started);
  const [hhem, hhemFull] = scores;
  const summaryWords = splitWords(summary.summary).length;
  const fullWords = splitWords(input.fullText).length;
  const sourceWords = input.article.source_word_count === null && !input.article.truncated
    ? input.article.word_count
    : input.article.source_word_count;
  const band = confidenceBand(hhem, input.bandThresholds);
  return EvalRowSchema.parse({
    date: input.date,
    run_id: input.runId,
    item_id: input.article.item_id,
    url_key: input.article.url_key,
    source_url: input.article.canonical_url,
    title: input.article.title ?? "Untitled item",
    vertical: null,
    model_id: summary.model_id,
    summary_attempt: summary.attempt,
    hhem,
    hhem_full: hhemFull,
    hhem_delta: roundToEven(hhem - hhemFull, 6),
    truncation_flagged: input.article.truncated,
    compression: fullWords === 0 ? 0 : summaryWords / fullWords,
    extraction_suspect: false,
    band,
    source_words_before_cap: sourceWords,
    source_words: input.article.word_count,
    summary_words: summaryWords,
    pipeline_fingerprint: null,
    output_digest: summary.output_digest,
    scorer_version: input.scorerVersion,
    scored_at: new Date().toISOString().replace(/\.\d{3}Z$/u, "Z"),
    score_ms: scoreMs,
    source_digest: createHash("sha256").update(sourceText, "utf8").digest("hex"),
  });
}

export async function readDigestEvaluationConfig(root: string): Promise<{
  evaluation: DigestEvaluationSettings;
  bandThresholds: { band_high_min: number; band_medium_min: number };
}> {
  const raw = JSON.parse(await readFile(join(root, "config", "idhazh.json"), "utf8")) as unknown;
  const thresholdSchema = z.object({
    evaluation: z.object({
      band_high_min: z.number().finite().min(0).max(1),
      band_medium_min: z.number().finite().min(0).max(1),
    }),
  });
  const thresholds = thresholdSchema.parse(raw).evaluation;
  return { evaluation: await readDigestEvaluationSettings(root), bandThresholds: thresholds };
}
