/** How does a retry reuse measured vectors while encoding newly admitted text? */
import type { DigestSearchInput, DigestSearchResult } from "./encode-digest-search-vectors";
import { prepareDigestSearch } from "./encode-digest-search-vectors";
import { mergeEmbeddings } from "./pack-digest-vectors";
import { selectRetrySearch } from "./select-retry-search";
import type { CompletedDigestSearch } from "./select-retry-search";
import { superviseDigestSearch } from "./supervise-digest-search";

export type RetryDigestSearch = CompletedDigestSearch & { unavailableIds: readonly string[] };

export async function runRetryDigestSearch(input: Parameters<typeof superviseDigestSearch>[0] & {
  modelId: string;
  previous?: RetryDigestSearch;
}): Promise<{ search: DigestSearchResult; completed: RetryDigestSearch }> {
  const prepared = await prepareDigestSearch(input);
  if (prepared.modelId !== input.modelId) {
    throw new Error("Search index encoder differs from the committed model configuration");
  }
  if (input.previous === undefined) {
    const search = prepared.status === null
      ? await superviseDigestSearch(input)
      : { embeddings: prepared.embeddings, status: prepared.status, skippedItemIds: prepared.selection.skippedItemIds };
    return {
      search,
      completed: {
        selected: prepared.selection.selected, embeddings: search.embeddings,
        unavailableIds: search.status === "unavailable"
          ? prepared.selection.selected.map(item => item.item_id) : [],
      },
    };
  }
  if (input.retained !== null) throw new Error("A retry cannot replace retained source search evidence");
  const previous = input.previous;
  const reused = selectRetrySearch({
    previous, selected: prepared.selection.selected, modelId: input.modelId,
  });
  let fresh: DigestSearchResult | null = null;
  if (reused.missing.length !== 0) {
    const missing = new Set(reused.missing);
    const newInput: DigestSearchInput = {
      ...input, items: input.items.filter(item => missing.has(item.item_id)), retained: null,
    };
    fresh = await superviseDigestSearch({ ...input, ...newInput });
  }
  const unavailableIds = new Set(previous.unavailableIds);
  if (unavailableIds.size !== previous.unavailableIds.length
    || [...unavailableIds].some(id => !previous.selected.some(item => item.item_id === id)
      || (previous.embeddings !== null && Object.hasOwn(previous.embeddings.vectors, id)))) {
    throw new Error("Unavailable search identity is not part of the completed selection");
  }
  if (fresh?.status === "unavailable") for (const id of reused.missing) unavailableIds.add(id);
  const unavailable = prepared.selection.selected.some(item => unavailableIds.has(item.item_id));
  const search: DigestSearchResult = {
    embeddings: mergeEmbeddings(reused.embeddings, fresh?.embeddings ?? null),
    status: unavailable ? "unavailable"
      : fresh?.status === "encoded" ? "encoded"
        : prepared.selection.selected.length === 0 ? "empty"
          : "retained",
    skippedItemIds: prepared.selection.skippedItemIds,
  };
  const selected = new Map(previous.selected.map(item => [item.item_id, item]));
  for (const item of prepared.selection.selected) selected.set(item.item_id, item);
  return {
    search,
    completed: {
      selected: [...selected.values()],
      embeddings: mergeEmbeddings(previous.embeddings, fresh?.embeddings ?? null),
      unavailableIds: [...unavailableIds],
    },
  };
}
