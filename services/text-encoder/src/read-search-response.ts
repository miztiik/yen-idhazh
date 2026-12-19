/** How does a search caller distinguish an interrupted body from an invalid payload? */
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";

export class SearchVectorsUnavailable extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, { cause });
  }
}

export async function readSearchResponse(
  response: Response,
  limit: number,
  signal: AbortSignal,
  timeout: AbortSignal,
  onBodyEnd?: () => void,
): Promise<unknown> {
  try {
    return await readOwnedResponse(response, limit, onBodyEnd);
  } catch (error) {
    signal.throwIfAborted();
    if (timeout.aborted && (error === timeout.reason
      || (error instanceof DOMException && (error.name === "AbortError" || error.name === "TimeoutError")))) {
      throw new SearchVectorsUnavailable("Search encoder response timed out", error);
    }
    throw new Error("Search encoder returned an invalid response", { cause: error });
  }
}
