/** Preserve safe publication process codes and both work and cleanup causes through supervision. */
import { z } from "zod";
import type { HttpChildFailurePolicy } from "@idhazh/serve-pipeline-apis/child-failure";
import { PagesStartupFailureSchema } from "./read-pages-startup";

export class PagesTaskError extends Error {
  constructor(readonly code: string, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "PagesTaskError";
  }
}

export function capturePagesFailure(): HttpChildFailurePolicy<PagesTaskError> {
  const capture = (error: unknown, cancelled = false) => {
    if (error instanceof PagesTaskError) return error;
    const code = cancelled ? "PAGES_TASK_CANCELLED" : error instanceof z.ZodError ? "PAGES_TASK_INVALID_INPUT" : "PAGES_TASK_FAILED";
    return new PagesTaskError(code, `${code}: the publication API operation did not complete`, error);
  };
  return {
    create: (code, message, cause) => new PagesTaskError(code, message, cause),
    capture,
    async retainCleanup(error, close) {
      try {
        await close();
      } catch (cleanup) {
        return new PagesTaskError(error.code, error.message,
          new AggregateError([error, cleanup], "Publication API execution and cleanup failed"));
      }
      return error;
    },
    startup(error, kind) {
      const code = error instanceof PagesTaskError ? error.code : `${kind}_STARTUP_FAILED`;
      const retained = new PagesTaskError(code, "HTTP child operation did not complete", error);
      return {
        error: retained,
        packet: PagesStartupFailureSchema.parse({
          event: `${kind.toLowerCase()}_startup_failed`, code,
          message: `${code}: HTTP child operation did not complete`, failure: null,
        }),
      };
    },
    describe: error => ({ code: capture(error).code }),
  };
}
