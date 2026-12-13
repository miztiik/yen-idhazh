/** Encode complete admitted texts once per request, keeping input positions and skips. */
import type { OperationMetadata } from "@idhazh/common-contracts";
import type { TextResult } from "./declare-encoder-client-contracts";
import { deriveVectorCacheKey, readStoryVectorCache, writeStoryVectorCache } from "./cache-story-vectors";
import type { VectorRole } from "./cache-story-vectors";
import { ClusterDeadlineError, ClusterInputError } from "./cluster-errors";
import { hoursToMicros, instantMicros } from "./cluster-utc";
import type { Article, ArticleWindow, Placement, Recipe, Settings, Skip } from "./declare-cluster-contracts";
import type { ClusterEncoder } from "./read-cluster-encoder";
import { containsPublishedAlnum } from "./story-unicode";

export type RepresentedWindow = {
  articles: Placement[];
  fullVectors: Map<string, readonly number[]>;
  titleVectors: Map<string, readonly number[]>;
  skips: Skip[];
  encodeElapsedMs?: number;
  vectorCacheHits?: number;
  vectorCacheMisses?: number;
};

function codePoints(text: string) {
  let length = 0;
  for (const _ of text) length++;
  return length;
}

export function articleSkip(
  article: Article,
  cutoff: bigint,
  since: bigint,
  maxChars: number,
  allowUndated = false,
): Skip | undefined {
  const { item_id } = article;
  if (!containsPublishedAlnum(article.summary)) return { item_id, role: "full", code: "EMPTY_TEXT" };
  if (codePoints(article.title) + codePoints(article.summary) > maxChars) {
    return { item_id, role: "full", code: "TEXT_TOO_LARGE" };
  }
  if (article.published_at === null) {
    return allowUndated ? undefined : { item_id, role: "full", code: "MISSING_TIME" };
  }
  let appeared: bigint;
  try { appeared = instantMicros(article.published_at); }
  catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw new ClusterInputError("Article time is not a valid UTC instant");
  }
  if (appeared < since || appeared > cutoff) return { item_id, role: "full", code: "OUT_OF_WINDOW" };
}

function validateBatchBounds(texts: readonly string[], maxCount: number, byteLimit: number): void {
  if (maxCount < 1) throw new ClusterInputError("Encoder work budget cannot fit one complete text");
  const envelopeBytes = Buffer.byteLength(JSON.stringify({ texts: [] }));
  for (const text of texts) {
    if (envelopeBytes + Buffer.byteLength(JSON.stringify(text)) > byteLimit) {
      throw new ClusterInputError("One text exceeds the encoder body bound");
    }
  }
}

function* encodeBatches(texts: readonly string[], maxCount: number, byteLimit: number): Generator<string[]> {
  validateBatchBounds(texts, maxCount, byteLimit);
  const envelopeBytes = Buffer.byteLength(JSON.stringify({ texts: [] }));
  let pending: string[] = [], bytes = envelopeBytes;
  for (const text of texts) {
    const textBytes = Buffer.byteLength(JSON.stringify(text));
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
  operation: OperationMetadata, deadline: number, signal: AbortSignal, cacheDir?: string,
): Promise<RepresentedWindow> {
  const started = performance.now();
  const eligible: Placement[] = [], skips: Skip[] = [];
  const cutoff = instantMicros(request.cutoff);
  const since = cutoff - hoursToMicros(recipe.window_hours);
  for (const placement of request.articles) {
    const allowUndated = recipe.allow_undated_same_day && placement.day === request.date;
    const skip = articleSkip(placement.article, cutoff, since, settings.max_article_chars, allowUndated);
    if (skip === undefined) eligible.push(placement);
    else skips.push(skip);
  }
  const slots: { role: VectorRole; text: string }[] = eligible.map(({ article }) => ({
    role: "full", text: `${article.title}. ${article.summary}`,
  }));
  if (recipe.policy.use_title_vectors) {
    slots.push(...eligible.map(({ article }) => ({ role: "title" as const, text: article.title })));
  }
  if (slots.length > settings.max_work_texts) throw new ClusterInputError("Article representation exceeds its work bound");
  const texts = slots.map(slot => slot.text);
  validateBatchBounds(texts, encoder.batchTexts, encoder.bodyBytes);

  const cacheEnabled = cacheDir !== undefined && settings.max_vector_cache_entries > 0 && slots.length > 0;
  let results: TextResult[] = [];
  let vectorCacheHits = 0;

  if (cacheEnabled) {
    signal.throwIfAborted();
    if (performance.now() >= deadline) throw new ClusterDeadlineError("Encoder request deadline elapsed");
    const encoderIdentity = encoder.binding.encoder;
    const keys = slots.map(slot => deriveVectorCacheKey(encoderIdentity, slot.role, slot.text));
    const cached = await readStoryVectorCache(cacheDir, settings.max_vector_cache_entries, encoderIdentity, keys);
    const missingKeys: string[] = [];
    const missingTexts: string[] = [];
    const queuedMissing = new Set<string>();
    for (let index = 0; index < slots.length; index++) {
      const key = keys[index]!;
      if (!cached.has(key) && !queuedMissing.has(key)) {
        queuedMissing.add(key);
        missingKeys.push(key);
        missingTexts.push(slots[index]!.text);
      }
    }
    const freshEncoded: TextResult[] = [];
    for (const batch of encodeBatches(missingTexts, encoder.batchTexts, encoder.bodyBytes)) {
      signal.throwIfAborted();
      const result = await encoder.encode(batch, operation, signal, deadline - performance.now());
      freshEncoded.push(...result);
    }
    const freshByKey = new Map<string, TextResult>();
    const newVectors = new Map<string, readonly number[]>();
    for (let index = 0; index < missingKeys.length; index++) {
      const key = missingKeys[index]!;
      const result = freshEncoded[index]!;
      freshByKey.set(key, result);
      if (result.status === "encoded") newVectors.set(key, result.vector);
    }
    const touchedHitKeys: string[] = [];
    results = keys.map(key => {
      const hit = cached.get(key);
      if (hit !== undefined) {
        vectorCacheHits++;
        touchedHitKeys.push(key);
        return { status: "encoded", tokens_in: 1, vector: Array.from(hit) };
      }
      return freshByKey.get(key)!;
    });
    signal.throwIfAborted();
    if (performance.now() >= deadline) throw new ClusterDeadlineError("Encoder request deadline elapsed");
    await writeStoryVectorCache(cacheDir, settings.max_vector_cache_entries, encoderIdentity, touchedHitKeys, newVectors);
  } else {
    for (const batch of encodeBatches(texts, encoder.batchTexts, encoder.bodyBytes)) {
      signal.throwIfAborted();
      const result = await encoder.encode(batch, operation, signal, deadline - performance.now());
      results.push(...result);
    }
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
  return {
    articles: eligible.filter(({ article }) => fullVectors.has(article.item_id)),
    fullVectors, titleVectors, skips,
    encodeElapsedMs: Math.max(0, performance.now() - started),
    vectorCacheHits,
    vectorCacheMisses: Math.max(0, slots.length - vectorCacheHits),
  };
}
