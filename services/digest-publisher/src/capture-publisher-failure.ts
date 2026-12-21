/** Preserve Publisher process failures without emitting private startup or command data. */
import type { HttpChildFailurePolicy } from "@idhazh/serve-pipeline-apis/child-failure";
import { z } from "zod";

export const PublisherStartupFailureSchema = z.strictObject({
  event: z.literal("typescript_api_startup_failed"),
  code: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
});

export class PublisherTaskError extends Error {
  constructor(readonly code: string, cause?: unknown) {
    super(`Digest Publisher task failed (${code})`, { cause });
  }
}

export function capturePublisherFailure(): HttpChildFailurePolicy<PublisherTaskError> {
  const capture = (error: unknown, cancelled = false) => error instanceof PublisherTaskError ? error
    : new PublisherTaskError(cancelled ? "CANCELLED" : "PUBLISHER_TASK_FAILED", error);
  return {
    create: (code, _message, cause) => new PublisherTaskError(code, cause),
    capture,
    async retainCleanup(error, close) {
      try { await close(); }
      catch (cleanup) { return new PublisherTaskError(error.code, new AggregateError([error, cleanup])); }
      return error;
    },
    startup(error) {
      const retained = capture(error);
      return { error: retained, packet: PublisherStartupFailureSchema.parse({
        event: "typescript_api_startup_failed", code: retained.code,
      }) };
    },
    describe: error => ({ code: capture(error).code }),
  };
}
