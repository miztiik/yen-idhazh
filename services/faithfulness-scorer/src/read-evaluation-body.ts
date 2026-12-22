/** How is a bounded UTF-8 JSON evaluation request read with exact media, size, and deadline refusals? */
import { createErrorDetail } from "./declare-faithfulness-evaluation";
import { FaithfulnessEvaluationFailure } from "./plan-faithfulness-windows";

const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

function isUnencodedUtf8Json(request: Request): boolean {
  const encoding = request.headers.get("content-encoding");
  if (encoding !== null && encoding.trim().toLowerCase() !== "identity") {
    return false;
  }
  const contentType = request.headers.get("content-type");
  if (contentType === null) return false;
  const [mediaPart, ...params] = contentType.split(";").map(part => part.trim());
  if (mediaPart === undefined || mediaPart.toLowerCase() !== "application/json") {
    return false;
  }
  for (const param of params) {
    if (param.length === 0) return false;
    const eq = param.indexOf("=");
    if (eq === -1) return false;
    const key = param.slice(0, eq).trim().toLowerCase();
    const rawValue = param.slice(eq + 1).trim();
    const unquoted = rawValue.startsWith("\"") && rawValue.endsWith("\"") && rawValue.length >= 2
      ? rawValue.slice(1, -1)
      : rawValue;
    if (key === "charset" && unquoted.toLowerCase() !== "utf-8") {
      return false;
    }
  }
  return true;
}

export async function readEvaluationJsonBody(
  request: Request,
  maxBytes: number,
  timeoutMs: number,
): Promise<unknown> {
  if (!isUnencodedUtf8Json(request)) {
    throw new FaithfulnessEvaluationFailure(createErrorDetail("UNSUPPORTED_MEDIA", "request"));
  }
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const trimmed = contentLength.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new FaithfulnessEvaluationFailure(createErrorDetail("INVALID_JSON", "request"));
    }
    if (Number(trimmed) > maxBytes) {
      throw new FaithfulnessEvaluationFailure(createErrorDetail("BODY_TOO_LARGE", "request"));
    }
  }
  if (request.body === null) {
    throw new FaithfulnessEvaluationFailure(createErrorDetail("INVALID_JSON", "request"));
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      reject(new FaithfulnessEvaluationFailure(createErrorDetail("INPUT_TIMEOUT", "request")));
    }, timeoutMs);
  });

  const abortPromise = new Promise<never>((_, reject) => {
    const onAbort = () => reject(
      new FaithfulnessEvaluationFailure(createErrorDetail("CLIENT_DISCONNECTED", "request")),
    );
    if (request.signal.aborted) {
      onAbort();
      return;
    }
    request.signal.addEventListener("abort", onAbort, { once: true });
  });

  try {
    for (;;) {
      const step = await Promise.race([reader.read(), timeoutPromise, abortPromise]);
      if (step.done) break;
      totalBytes += step.value.byteLength;
      if (totalBytes > maxBytes) {
        throw new FaithfulnessEvaluationFailure(createErrorDetail("BODY_TOO_LARGE", "request"));
      }
      chunks.push(step.value);
    }
  } catch (error) {
    // Do not await reader.cancel(): re-wrapped requests on Windows can keep cancel() pending.
    void reader.cancel().catch(() => {});
    if (request.signal.aborted && !timedOut) {
      throw new FaithfulnessEvaluationFailure(createErrorDetail("CLIENT_DISCONNECTED", "request"));
    }
    if (error instanceof FaithfulnessEvaluationFailure) throw error;
    throw new FaithfulnessEvaluationFailure(createErrorDetail("INVALID_JSON", "request"));
  } finally {
    clearTimeout(timer);
    try { reader.releaseLock(); } catch { /* reader may still be cancelling */ }
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  let text: string;
  try {
    text = utf8Decoder.decode(combined);
  } catch {
    throw new FaithfulnessEvaluationFailure(createErrorDetail("INVALID_JSON", "request"));
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new FaithfulnessEvaluationFailure(createErrorDetail("INVALID_JSON", "request"));
  }
}
