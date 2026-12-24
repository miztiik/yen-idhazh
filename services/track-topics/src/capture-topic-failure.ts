/** Which safe failure codes survive the track-topics child's startup, work and cleanup? */
import { z } from "zod";
import type { HttpChildFailurePolicy } from "@idhazh/serve-pipeline-apis/child-failure";
import { TrackTopicsStartupFailureSchema } from "./read-topic-startup";

export class TrackTopicsError extends Error {
  constructor(readonly code: string, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "TrackTopicsError";
  }
}

export function captureTopicFailure(): HttpChildFailurePolicy<TrackTopicsError> {
  const capture = (error: unknown, cancelled = false) => {
    if (error instanceof TrackTopicsError) return error;
    if (cancelled) return new TrackTopicsError("TRACK_TOPICS_CANCELLED", "The track-topics task was cancelled", error);
    const code = error instanceof z.ZodError ? "TRACK_TOPICS_INVALID_INPUT" : "TRACK_TOPICS_TASK_FAILED";
    return new TrackTopicsError(code, `${code}: the track-topics operation did not complete`, error);
  };
  return {
    create: (code, message, cause) => new TrackTopicsError(code, message, cause),
    capture,
    async retainCleanup(error, close) {
      try {
        await close();
      } catch (cleanup) {
        return new TrackTopicsError(error.code, error.message,
          new AggregateError([error, cleanup], "Track-topics execution and cleanup failed"));
      }
      return error;
    },
    startup(error, kind) {
      const code = error instanceof TrackTopicsError ? error.code : `${kind}_STARTUP_FAILED`;
      const retained = new TrackTopicsError(code, "HTTP child operation did not complete", error);
      return {
        error: retained,
        packet: TrackTopicsStartupFailureSchema.parse({
          event: `${kind.toLowerCase()}_startup_failed`, code, message: `${code}: HTTP child operation did not complete`,
          failure: null,
        }),
      };
    },
    describe: error => ({ code: capture(error).code }),
  };
}
