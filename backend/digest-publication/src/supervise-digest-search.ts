/** How does one digest run use the supervised native search encoder? */
import type { ServerRun } from "@idhazh/serve-pipeline-apis/evidence";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { SEARCH_GROUP } from "@idhazh/text-encoder/search-contracts";
import { SearchAssetError, SearchTaskError, superviseSearchEncoder } from "@idhazh/text-encoder/supervise-search-encoder";
import { encodeDigestSearchWithBinding, prepareDigestSearch } from "./encode-digest-search-vectors";
import type { DigestSearchInput, DigestSearchResult } from "./encode-digest-search-vectors";

export async function superviseDigestSearch(
  input: DigestSearchInput & { run: ServerRun },
): Promise<DigestSearchResult> {
  const prepared = await prepareDigestSearch(input);
  const server = await loadHonoSettings(input.root, SEARCH_GROUP);
  if (prepared.status !== null) return {
    embeddings: prepared.embeddings, status: prepared.status, skippedItemIds: prepared.selection.skippedItemIds,
  };
  let requestError: unknown;
  let requestFailed = false;
  let ready = false;
  let lostWhileRequesting = false;
  try {
    return await superviseSearchEncoder({
      root: input.root, server, run: input.run, signal: input.signal,
      async request(binding, signal) {
        ready = true;
        try {
          return await encodeDigestSearchWithBinding({ ...input, signal }, binding);
        } catch (error) {
          requestFailed = true;
          requestError = error;
          lostWhileRequesting = signal.aborted && error === signal.reason;
          throw error;
        }
      },
    });
  } catch (error) {
    input.signal.throwIfAborted();
    if (ready && (!requestFailed || lostWhileRequesting)
      && error instanceof SearchTaskError && error.code === "TYPESCRIPT_API_CHILD_EXIT") {
      return { embeddings: prepared.embeddings, status: "unavailable", skippedItemIds: prepared.selection.skippedItemIds };
    }
    if (requestFailed) throw requestError;
    if ((error instanceof SearchAssetError && error.code === "ASSETS_MISSING")
      || (error instanceof SearchTaskError && error.code === "TYPESCRIPT_API_READY_TIMEOUT")) {
      return { embeddings: prepared.embeddings, status: "unavailable", skippedItemIds: prepared.selection.skippedItemIds };
    }
    throw error;
  }
}
