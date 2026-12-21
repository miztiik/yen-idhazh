/** Can one JSON command be read without exceeding its configured byte bound? */
export class CommandBodyError extends Error {
  constructor(
    readonly status: 400 | 413, message: string,
    readonly reason: "INVALID_REQUEST" | "UNSUPPORTED_MEDIA" | "BODY_TOO_LARGE" | "INPUT_TIMEOUT" = "INVALID_REQUEST",
  ) { super(message); }
}

export class InvalidUtf8BodyError extends CommandBodyError {
  constructor() { super(400, "Request body must be UTF-8 JSON"); }
}

export async function readOperatorCommand(
  request: Request, maxBytes: number,
  timeout?: { ms: number; onCleanupError: () => void; parseJson?: (text: string) => unknown; preserveBom?: boolean },
): Promise<unknown> {
  if (request.signal.aborted) throw new CommandBodyError(400, "Operator request aborted");
  if (request.headers.has("Origin")) throw new CommandBodyError(400, "Commands accept operator requests, not browser origins");
  if (request.headers.get("Content-Type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") {
    throw new CommandBodyError(400, "Content-Type must be application/json", "UNSUPPORTED_MEDIA");
  }
  const length = request.headers.get("Content-Length");
  if (length !== null && /^\d+$/.test(length) && Number(length) > maxBytes) {
    await request.body?.cancel();
    throw new CommandBodyError(413, "Request body exceeds max_request_body_bytes", "BODY_TOO_LARGE");
  }
  if (request.body === null) throw new CommandBodyError(400, "JSON request body is required");
  const reader = request.body.getReader();
  let expired = false;
  const timer = timeout === undefined ? undefined : setTimeout(() => {
    expired = true;
    void reader.cancel().catch(timeout.onCleanupError);
  }, timeout.ms);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (expired) throw new CommandBodyError(400, "Request body exceeded the configured lifecycle timeout", "INPUT_TIMEOUT");
      if (part.done) break;
      size += part.value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new CommandBodyError(413, "Request body exceeds max_request_body_bytes", "BODY_TOO_LARGE");
      }
      chunks.push(part.value);
    }
  } catch (error) {
    if (request.signal.aborted) throw new CommandBodyError(400, "Operator request aborted");
    throw error;
  } finally { clearTimeout(timer); reader.releaseLock(); }
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: timeout?.preserveBom ?? false }).decode(Buffer.concat(chunks)); }
  catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new InvalidUtf8BodyError();
  }
  return timeout?.parseJson === undefined ? JSON.parse(text) : timeout.parseJson(text);
}
