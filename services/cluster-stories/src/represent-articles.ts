/** Encode complete admitted texts once per request, keeping input positions and skips. */
import type { OperationMetadata } from "@idhazh/common-contracts";
import type { TextResult } from "../../text-encoder/src/declare-encoder-contracts";
import { ClusterInputError } from "./cluster-errors";
import { hoursToMicros, instantMicros } from "./cluster-utc";
import type { Article, ArticleWindow, Placement, Recipe, Settings, Skip } from "./declare-cluster-contracts";
import type { ClusterEncoder } from "./read-cluster-encoder";
import { containsPublishedAlnum } from "./story-unicode";

export type RepresentedWindow = {
  articles: Placement[];
  fullVectors: Map<string, readonly number[]>;
  titleVectors: Map<string, readonly number[]>;
  skips: Skip[];
};

function codePoints(text: string) {
  let length = 0;
  for (const _ of text) length++;
  return length;
}

export function articleSkip(article: Article, cutoff: bigint, since: bigint, maxChars: number): Skip | undefined {
  const { item_id } = article;
  if (!containsPublishedAlnum(article.summary)) return { item_id, role: "full", code: "EMPTY_TEXT" };
  if (codePoints(article.title) + codePoints(article.summary) > maxChars) {
    return { item_id, role: "full", code: "TEXT_TOO_LARGE" };
  }
  if (article.published_at === null) return { item_id, role: "full", code: "MISSING_TIME" };
  let appeared: bigint;
  try { appeared = instantMicros(article.published_at); }
  catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw new ClusterInputError("Article time is not a valid UTC instant");
  }
  if (appeared < since || appeared > cutoff) return { item_id, role: "full", code: "OUT_OF_WINDOW" };
}

function* encodeBatches(texts: string[], maxCount: number, byteLimit: number): Generator<string[]> {
  if (maxCount < 1) throw new ClusterInputError("Encoder work budget cannot fit one complete text");
  const envelopeBytes = Buffer.byteLength(JSON.stringify({ texts: [] }));
  let pending: string[] = [], bytes = envelopeBytes;
  for (const text of texts) {
    const textBytes = Buffer.byteLength(JSON.stringify(text));
    if (envelopeBytes + textBytes > byteLimit) throw new ClusterInputError("One text exceeds the encoder body bound");
    if (pending.length === maxCount || bytes + textBytes + Number(pending.length > 0) > byteLimit) {
      yield pending;
      pending = [];
      bytes = envelopeBytes;
    }
    bytes += textBytes + Number(pending.length > 0);
    pending.push(text);
  }
  if (pending.length > 0) yield pending;
}

export async function representArticles(
  request: ArticleWindow, recipe: Recipe, settings: Settings, encoder: ClusterEncoder,
  operation: OperationMetadata, deadline: number, signal: AbortSignal,
): Promise<RepresentedWindow> {
  const eligible: Placement[] = [], skips: Skip[] = [];
  const cutoff = instantMicros(request.cutoff);
  const since = cutoff - hoursToMicros(recipe.window_hours);
  for (const placement of request.articles) {
    const skip = articleSkip(placement.article, cutoff, since, settings.max_article_chars);
    if (skip === undefined) eligible.push(placement);
    else skips.push(skip);
  }
  const texts = eligible.map(({ article }) => `${article.title}. ${article.summary}`);
  if (recipe.policy.use_title_vectors) texts.push(...eligible.map(({ article }) => article.title));
  if (texts.length > settings.max_work_texts) throw new ClusterInputError("Article representation exceeds its work bound");
  const results: TextResult[] = [];
  for (const batch of encodeBatches(texts, encoder.batchTexts, encoder.bodyBytes)) {
    signal.throwIfAborted();
    const result = await encoder.encode(batch, operation, signal, deadline - performance.now());
    results.push(...result);
  }
  const fullVectors: RepresentedWindow["fullVectors"] = new Map();
  const titleVectors: RepresentedWindow["titleVectors"] = new Map();
  for (const [index, { article }] of eligible.entries()) {
    const full = results[index]!;
    if (full.status === "encoded") fullVectors.set(article.item_id, full.vector);
    else skips.push({ item_id: article.item_id, role: "full", code: full.code });
    if (recipe.policy.use_title_vectors) {
      const title = results[eligible.length + index]!;
      if (title.status === "encoded") titleVectors.set(article.item_id, title.vector);
      else skips.push({ item_id: article.item_id, role: "title", code: title.code });
    }
  }
  return { articles: eligible.filter(({ article }) => fullVectors.has(article.item_id)), fullVectors, titleVectors, skips };
}
