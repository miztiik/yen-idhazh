/** Read bounded JSON from a verified listener, marking the end of transport before decoding. */
export { readMatchedResponseContext, timeOwnedHttpResponse, warnUnobservedHttpTiming } from "./observe-owned-http-response";
export type { OwnedHttpTiming } from "./observe-owned-http-response";

export class OwnedResponseBodyError extends Error {
  constructor(readonly code: "empty" | "too_large") {
    super(code === "empty" ? "Owned listener returned no response body" : "Owned listener response exceeds its byte limit");
    this.name = "OwnedResponseBodyError";
  }
}

export async function readOwnedResponse(
  response: Response, limit: number, onBodyEnd?: () => void,
): Promise<unknown> {
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let count = 0;
  try {
    if (reader === undefined) throw new OwnedResponseBodyError("empty");
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      count += value.byteLength;
      if (count > limit) throw new OwnedResponseBodyError("too_large");
      chunks.push(value);
    }
    if (count === 0) throw new OwnedResponseBodyError("empty");
  } finally {
    try { onBodyEnd?.(); }
    finally {
      if (reader !== undefined) await reader.cancel().finally(() => reader.releaseLock());
    }
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, count)));
}
