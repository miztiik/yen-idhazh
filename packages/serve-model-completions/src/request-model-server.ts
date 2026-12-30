/** How does a caller send one request to a running model server and read its reply or failure? */
import { FailureSchema, ServingError } from "./declare-serving-failures";

export async function requestModelServer(input: {
  origin: string; path: string; signal: AbortSignal; headers?: Record<string, string>;
  /** Sent with POST; left out, the request reads with GET. */
  body?: object;
}): Promise<unknown> {
  const init = {
    method: input.body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", ...input.headers },
    body: input.body === undefined ? undefined : JSON.stringify(input.body),
    signal: input.signal,
    // A reply can take minutes, so the client sets no limit of its own; the caller's signal does.
    timeout: false,
  };
  const response = await fetch(new URL(input.path, input.origin), init);
  const body: unknown = await response.json();
  if (response.ok) return body;
  throw new ServingError(FailureSchema.parse(body).code);
}
