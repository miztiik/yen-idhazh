/** Does publication use the real owned search route without changing retained bytes? */
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { createRootContext } from "@idhazh/common-contracts";
import { startSearchTestServer } from "../../../services/text-encoder/test/start-search-test-server";
import { encodeDigestSearchWithBinding } from "../src/encode-digest-search-vectors";
import { vectorBytes, SEARCH_DIMENSIONS } from "../src/pack-digest-vectors";

const root = fileURLToPath(new URL("../../../", import.meta.url));

test("encodes only admitted readable items, retains retry bytes, and degrades when the service stops", async () => {
  const { binding, leaseBytes, server, clientRoot, close } = await startSearchTestServer(root);
  const input = {
    root: clientRoot, date: new Date().toISOString().slice(0, 10), operation: createRootContext(),
    signal: new AbortController().signal, retained: null,
    items: [
      { item_id: "ai-01", title: "Solar capacity rises", summary: "A new record was set." },
      { item_id: "ai-02", title: "\u65e5\u672c", summary: "\u65b0\u805e" },
    ],
  };
  try {
    const first = await encodeDigestSearchWithBinding(input, binding);
    expect(first.status).toBe("encoded");
    expect(first.skippedItemIds).toEqual(["ai-02"]);
    expect(vectorBytes(first.embeddings!.vectors["ai-01"]!, SEARCH_DIMENSIONS)).not.toBeNull();
    expect(Object.keys(first.embeddings!.vectors)).toEqual(["ai-01"]);
    const recovered = await encodeDigestSearchWithBinding({ ...input, date: "2000-01-01" }, binding);
    expect(recovered.status).toBe("encoded");
    expect(recovered.embeddings).toEqual(first.embeddings);
    const wrongIdentity = { ...binding, encoder: { ...binding.encoder, model_id: "wrong-model" } };
    await expect(encodeDigestSearchWithBinding(input, wrongIdentity)).rejects.toThrow();
    const wrongLease = { ...binding, lease: "cd".repeat(leaseBytes) };
    await expect(encodeDigestSearchWithBinding(input, wrongLease)).rejects.toThrow("LEASE_FORBIDDEN");
    await expect(encodeDigestSearchWithBinding({
      ...input, items: [input.items[0]!, input.items[0]!],
    }, binding)).rejects.toThrow("duplicate");
    await server.stop(true);
    const retried = await encodeDigestSearchWithBinding({
      ...input, date: "2000-01-01", retained: { embeddings: {
        ...first.embeddings!, vectors: { ...first.embeddings!.vectors, "ai-02": first.embeddings!.vectors["ai-01"]! },
      } }, items: [input.items[0]!],
    }, binding);
    expect(retried.status).toBe("retained");
    expect(retried.embeddings).toEqual(first.embeddings);
    await expect(encodeDigestSearchWithBinding({
      ...input, retained: { embeddings: { ...first.embeddings!, model_id: "wrong-model" } },
    }, binding)).rejects.toThrow("invalid identity");
    expect((await encodeDigestSearchWithBinding(input, binding)).status).toBe("unavailable");
  } finally {
    await server.stop(true);
    await close();
  }
}, 120_000);
