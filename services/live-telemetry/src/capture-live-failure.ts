/** Preserve safe live telemetry process codes and both work and cleanup causes through supervision. */
import { z } from "zod";
import type { HttpChildFailurePolicy } from "@idhazh/serve-pipeline-apis/child-failure";
import { LiveStartupFailureSchema } from "./read-live-startup";

export class LiveTaskError extends Error {
  constructor(readonly code: string, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "LiveTaskError";
  }
}

export function captureLiveFailure(): HttpChildFailurePolicy<LiveTaskError> {
  const capture = (error: unknown, cancelled = false) => {
    if (error instanceof LiveTaskError) return error;
    const code = cancelled ? "LIVE_TASK_CANCELLED" : error instanceof z.ZodError ? "LIVE_TASK_INVALID_INPUT" : "LIVE_TASK_FAILED";
    return new LiveTaskError(code, `${code}: the live telemetry API operation did not complete`, error);
  };
  return {
    create: (code, message, cause) => new LiveTaskError(code, message, cause),
    capture,
    async retainCleanup(error, close) {
      try {
        await close();
      } catch (cleanup) {
        return new LiveTaskError(error.code, error.message,
          new AggregateError([error, cleanup], "Live telemetry API execution and cleanup failed"));
      }
      return error;
    },
    startup(error, kind) {
      const code = error instanceof LiveTaskError ? error.code : `${kind}_STARTUP_FAILED`;
      const retained = new LiveTaskError(code, "HTTP child operation did not complete", error);
      return {
        error: retained,
        packet: LiveStartupFailureSchema.parse({
          event: `${kind.toLowerCase()}_startup_failed`, code,
          message: `${code}: HTTP child operation did not complete`, failure: null,
        }),
      };
    },
    describe: error => ({ code: capture(error).code }),
  };
}
