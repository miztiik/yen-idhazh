/** Preserve safe Top stories process codes and both work and cleanup causes through supervision. */
import { z } from "zod";
import type { HttpChildFailurePolicy } from "@idhazh/serve-pipeline-apis/child-failure";
import { TopStoriesApiStartupFailureSchema } from "./read-top-stories-startup";

export class TopStoriesApiError extends Error {
  constructor(readonly code: string, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "TopStoriesApiError";
  }
}

export function captureTopStoriesFailure(): HttpChildFailurePolicy<TopStoriesApiError> {
  const capture = (error: unknown, cancelled = false) => {
    if (error instanceof TopStoriesApiError) return error;
    if (cancelled) return new TopStoriesApiError("TOP_STORIES_CANCELLED", "Top stories API task was cancelled", error);
    const code = error instanceof z.ZodError ? "TOP_STORIES_INVALID_INPUT" : "TOP_STORIES_TASK_FAILED";
    return new TopStoriesApiError(code, `${code}: Top stories API operation did not complete`, error);
  };
  return {
    create: (code, message, cause) => new TopStoriesApiError(code, message, cause),
    capture,
    async retainCleanup(error, close) {
      try {
        await close();
      } catch (cleanup) {
        return new TopStoriesApiError(
          error.code,
          error.message,
          new AggregateError([error, cleanup], "Top stories API execution and cleanup failed"),
        );
      }
      return error;
    },
    startup(error, kind) {
      const code = error instanceof TopStoriesApiError ? error.code : `${kind}_STARTUP_FAILED`;
      const retained = new TopStoriesApiError(code, "HTTP child operation did not complete", error);
      return {
        error: retained,
        packet: TopStoriesApiStartupFailureSchema.parse({
          event: `${kind.toLowerCase()}_startup_failed`,
          code,
          message: `${code}: HTTP child operation did not complete`,
          failure: null,
        }),
      };
    },
    describe: error => ({ code: capture(error).code }),
  };
}
