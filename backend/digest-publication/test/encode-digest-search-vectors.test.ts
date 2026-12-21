/** Does publication use the real owned search route without changing retained bytes? */
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { createRootContext, writeTraceContext } from "@idhazh/common-contracts";
import type { SearchEncodingTiming } from "@idhazh/text-encoder/search-vectors";
import { startSearchTestServer } from "../../../services/text-encoder/test/start-search-test-server";
import { encodeDigestSearchWithBinding } from "../src/encode-digest-search-vectors";
import { vectorBytes, SEARCH_DIMENSIONS } from "../src/pack-digest-vectors";

const root = fileURLToPath(new URL("../../../", import.meta.url));

test("encodes only admitted readable items, retains retry bytes, and degrades when the service stops", async () => {
  let removeOrReplace: ("absent" | "foreign")[] = [];
  const { binding, leaseBytes, server, clientRoot, close, requestContexts } = await startSearchTestServer(root, 1, response => {
    const trace = removeOrReplace.shift();
    if (trace === undefined) return response;
    const headers = new Headers(response.headers);
    headers.delete("traceparent");
    if (trace === "foreign") headers.set("traceparent", writeTraceContext(createRootContext()).traceparent!);
    return new Response(response.body, { status: response.status, headers });
  });
  const measured: SearchEncodingTiming[] = [];
  const input = {
    root: clientRoot, date: new Date().toISOString().slice(0, 10), operation: createRootContext(),
    signal: new AbortController().signal, retained: null,
    observe: (timing: SearchEncodingTiming) => measured.push(timing),
    items: [
      { item_id: "ai-01", title: "Solar capacity rises", summary: "A new record was set." },
      { item_id: "ai-02", title: "\u65e5\u672c", summary: "\u65b0\u805e" },
      { item_id: "ai-03", title: "Battery storage rises", summary: "Capacity doubled." },
    ],
  };
  try {
    const first = await encodeDigestSearchWithBinding(input, binding);
    expect(first.status).toBe("encoded");
    expect(first.skippedItemIds).toEqual(["ai-02"]);
    expect(vectorBytes(first.embeddings!.vectors["ai-01"]!, SEARCH_DIMENSIONS)).not.toBeNull();
    expect(Object.keys(first.embeddings!.vectors)).toEqual(["ai-01", "ai-03"]);
    expect(requestContexts).toHaveLength(2);
    expect(new Set(requestContexts.map(context => context.traceId)).size).toBe(2);
    expect(measured).toHaveLength(2);
    for (const [index, request] of requestContexts.entries()) {
      expect(measured[index]?.operation.traceId).toBe(request.traceId);
      expect(measured[index]?.operation.spanId).not.toBe(request.spanId);
      expect(measured[index]?.elapsed_ms).toBeGreaterThanOrEqual(0);
      expect(measured[index]?.outcome).toBe("success");
    }
    removeOrReplace = ["absent", "foreign"];
    const recovered = await encodeDigestSearchWithBinding({ ...input, date: "2000-01-01" }, binding);
    expect(recovered.status).toBe("encoded");
    expect(recovered.embeddings).toEqual(first.embeddings);
    expect(removeOrReplace).toEqual([]);
    expect(measured).toHaveLength(2);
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
      } }, items: [input.items[0]!, input.items[2]!],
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
