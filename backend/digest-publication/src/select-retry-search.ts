/** Which search vectors can a fresh-base retry reuse without encoding again? */
import { DigestEmbeddingsSchema } from "@idhazh/common-contracts/schemas/digest-day";
import { SEARCH_DIMENSIONS, SEARCH_DTYPE, vectorBytes } from "./pack-digest-vectors";
import type { DigestEmbeddings } from "./pack-digest-vectors";

type SelectedText = { item_id: string; text: string };

export type CompletedDigestSearch = {
  selected: readonly SelectedText[];
  embeddings: DigestEmbeddings | null;
};

export function selectRetrySearch(input: {
  previous: CompletedDigestSearch;
  selected: readonly SelectedText[];
  modelId: string;
}): { embeddings: DigestEmbeddings | null; missing: string[] } {
  const previous = new Map(input.previous.selected.map(item => [item.item_id, item.text]));
  const current = new Map(input.selected.map(item => [item.item_id, item.text]));
  if (previous.size !== input.previous.selected.length || current.size !== input.selected.length) {
    throw new Error("Search selection repeats an item identity");
  }
  for (const [id, text] of current) {
    if (previous.has(id) && previous.get(id) !== text) {
      throw new Error("Retry search text differs from the completed attempt");
    }
  }
  const stored = input.previous.embeddings === null
    ? null : DigestEmbeddingsSchema.parse(input.previous.embeddings);
  if (stored !== null && (stored.model_id !== input.modelId
    || stored.dimensions !== SEARCH_DIMENSIONS || stored.dtype !== SEARCH_DTYPE
    || Object.entries(stored.vectors).some(([id, vector]) =>
      !previous.has(id) || vectorBytes(vector, SEARCH_DIMENSIONS) === null))) {
    throw new Error("Completed search vectors differ from their selection or encoder");
  }
  return {
    embeddings: stored === null ? null : {
      ...stored,
      vectors: Object.fromEntries(Object.entries(stored.vectors).filter(([id]) => current.has(id))),
    },
    missing: input.selected.filter(item => !previous.has(item.item_id)).map(item => item.item_id),
  };
}
