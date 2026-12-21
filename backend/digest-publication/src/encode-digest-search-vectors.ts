/** How are admitted fresh search vectors encoded or retained for one digest run? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { DigestDateSchema, DigestEmbeddingsSchema } from "@idhazh/common-contracts/schemas/digest-day";
import {
  SearchModelConfigSchema, SearchSettingsSchema,
} from "@idhazh/text-encoder/search-contracts";
import type { SearchBinding } from "@idhazh/text-encoder/search-contracts";
import {
  requestSearchVectors, SearchVectorsUnavailable,
} from "@idhazh/text-encoder/search-vectors";
import type { SearchEncodingTiming } from "@idhazh/text-encoder/search-vectors";
import { selectSearchableTexts } from "./choose-searchable-text";
import type { SearchableDigestItem } from "./choose-searchable-text";
import { packDigestVectors, SEARCH_DIMENSIONS, SEARCH_DTYPE, vectorBytes } from "./pack-digest-vectors";
import type { DigestEmbeddings } from "./pack-digest-vectors";

const AssistSchema = z.looseObject({
  assist: z.looseObject({
    max_tokens: z.int().min(16).max(512),
    min_readable_letter_share: z.number().min(0).max(1),
  }),
});

export interface DigestSearchInput {
  root: string;
  date: string;
  /** Already admitted, successfully projected items only. */
  items: readonly SearchableDigestItem[];
  /** A validated retained run, including one whose embeddings are null, is never re-encoded. */
  retained: { embeddings: DigestEmbeddings | null } | null;
  operation: OperationMetadata;
  signal: AbortSignal;
  observe?: (timing: SearchEncodingTiming) => void;
}

export interface DigestSearchResult {
  embeddings: DigestEmbeddings | null;
  status: "encoded" | "retained" | "empty" | "unavailable";
  skippedItemIds: string[];
}

export async function prepareDigestSearch(input: DigestSearchInput) {
  input.signal.throwIfAborted();
  DigestDateSchema.parse(input.date);
  const raw = JSON.parse(await readFile(join(input.root, "config", "idhazh.json"), "utf8")) as unknown;
  const config = SearchModelConfigSchema.parse(raw);
  const assist = AssistSchema.parse(raw).assist;
  SearchSettingsSchema.parse(JSON.parse(await readFile(
    join(input.root, "config", "text-encoder", "search-settings.json"), "utf8",
  )));
  if (new Set(input.items.map(item => item.item_id)).size !== input.items.length) {
    throw new Error("duplicate admitted search item IDs");
  }
  const selection = selectSearchableTexts(input.items, assist);
  let embeddings: DigestEmbeddings | null = null;
  if (input.retained?.embeddings != null) {
    const stored = DigestEmbeddingsSchema.parse(input.retained.embeddings);
    if (stored.model_id !== config.classification_encoding.model_id
      || stored.dimensions !== SEARCH_DIMENSIONS || stored.dtype !== SEARCH_DTYPE
      || Object.values(stored.vectors).some(vector => vectorBytes(vector, SEARCH_DIMENSIONS) === null)) {
      throw new Error("retained search vectors have an invalid identity or bytes");
    }
    const admitted = new Set(input.items.map(item => item.item_id));
    embeddings = { ...stored, vectors: Object.fromEntries(
      Object.entries(stored.vectors).filter(([id]) => admitted.has(id)),
    ) };
  }
  const status: DigestSearchResult["status"] | null = input.retained !== null ? "retained"
    : selection.selected.length === 0 ? "empty" : null;
  return { assist, modelId: config.classification_encoding.model_id, selection, embeddings, status };
}

/** Call only with a binding provided directly by the owned supervisor. */
export async function encodeDigestSearchWithBinding(
  input: DigestSearchInput,
  binding: SearchBinding,
): Promise<DigestSearchResult> {
  const prepared = await prepareDigestSearch(input);
  if (prepared.status !== null) return {
    embeddings: prepared.embeddings, status: prepared.status, skippedItemIds: prepared.selection.skippedItemIds,
  };
  try {
    const vectors = await requestSearchVectors({
      root: input.root, binding, texts: prepared.selection.selected.map(item => item.text),
      maxTokens: prepared.assist.max_tokens, operation: input.operation, signal: input.signal,
      ...(input.observe === undefined ? {} : { observe: input.observe }),
    });
    return {
      embeddings: packDigestVectors(prepared.selection.selected.map(item => item.item_id), vectors,
        { model_id: prepared.modelId }),
      status: "encoded", skippedItemIds: prepared.selection.skippedItemIds,
    };
  } catch (error) {
    if (!(error instanceof SearchVectorsUnavailable)) throw error;
    return { embeddings: prepared.embeddings, status: "unavailable", skippedItemIds: prepared.selection.skippedItemIds };
  }
}
