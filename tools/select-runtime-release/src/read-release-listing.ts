/** What does the official llama.cpp release listing say right now? */

// The official listing and its page bound are protocol facts, not a release policy. The address is
// committed rather than read from the environment because this request carries a credential.
export const RELEASES_URL = "https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=20";
const LOOKUP_TIMEOUT_MS = 60_000;

export type Transport = (url: string, init: RequestInit) => Promise<Response>;

/** One bounded lookup. The credential rides this request only, and a redirect is refused so it cannot follow one. */
export async function readReleaseListing(token: string, transport: Transport = fetch): Promise<unknown[]> {
  const response = await transport(RELEASES_URL, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" },
    redirect: "error",
    signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`release listing lookup failed with HTTP ${response.status}`);
  const listing: unknown = await response.json();
  if (!Array.isArray(listing)) throw new Error("release metadata must be a list");
  return listing;
}
