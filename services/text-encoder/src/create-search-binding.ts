/** What does one caller receive to reach the owned search encoder? */
import { SEARCH_VERSION, SearchBindingSchema } from "./declare-search-contracts";
import type { SearchBinding, SearchIdentity, SearchSettings } from "./declare-search-contracts";

// The binding names no address: a caller takes it only from the committed listener (Guardrail #11).
export function createSearchBinding(input: {
  lease: string; settings: SearchSettings; capacity: number; encoder: SearchIdentity;
}): SearchBinding {
  const { lease, settings, capacity, encoder } = input;
  return SearchBindingSchema.parse({
    version: SEARCH_VERSION, lease, encoder,
    limits: {
      max_texts: settings.max_texts, max_tokens: capacity,
      request_timeout_ms: settings.request_timeout_ms, max_response_bytes: settings.max_response_bytes,
    },
  });
}
