/** Read only a bounded JSON response from an already verified loopback listener. */
export async function readOwnedResponse(response: Response, limit: number): Promise<unknown> {
  const reader = response.body?.getReader();
  if (reader === undefined) throw new Error("Owned listener returned no response body");
  const chunks: Uint8Array[] = [];
  let count = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      count += value.byteLength;
      if (count > limit) throw new Error("Owned listener response exceeds its byte limit");
      chunks.push(value);
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, count)));
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
}
