/** Does a stopped response differ from a malformed response at the real HTTP boundary? */
import { expect, test } from "bun:test";
import { readSearchResponse, SearchVectorsUnavailable } from "../src/read-search-response";

test("classifies a body timeout as unavailable, but refuses malformed bodies and propagates cancellation", async () => {
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      if (new URL(request.url).pathname === "/malformed") return new Response("{");
      return new Response(new ReadableStream({
        start(controller) { controller.enqueue(new TextEncoder().encode("{")); },
      }));
    },
  });
  const origin = `http://127.0.0.1:${server.port}`;
  try {
    const caller = new AbortController();
    const timeout = AbortSignal.timeout(200);
    const stalled = await fetch(`${origin}/stalled`, { signal: AbortSignal.any([caller.signal, timeout]) });
    await expect(readSearchResponse(stalled, 1024, caller.signal, timeout)).rejects.toBeInstanceOf(SearchVectorsUnavailable);

    const deadline = AbortSignal.timeout(5_000);
    const malformed = await fetch(`${origin}/malformed`, { signal: AbortSignal.any([caller.signal, deadline]) });
    await expect(readSearchResponse(malformed, 1024, caller.signal, deadline)).rejects.toThrow("invalid response");
    const lateMalformed = await fetch(`${origin}/malformed`);
    const expired = AbortSignal.timeout(10);
    await Bun.sleep(20);
    await expect(readSearchResponse(lateMalformed, 1024, caller.signal, expired)).rejects.toThrow("invalid response");

    const cancelled = new AbortController();
    const cancelDeadline = AbortSignal.timeout(5_000);
    const response = await fetch(`${origin}/stalled`, { signal: AbortSignal.any([cancelled.signal, cancelDeadline]) });
    const reason = new Error("caller cancelled");
    const reading = readSearchResponse(response, 1024, cancelled.signal, cancelDeadline);
    cancelled.abort(reason);
    await expect(reading).rejects.toBe(reason);
  } finally {
    await server.stop(true);
  }
});
