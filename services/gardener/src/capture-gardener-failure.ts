/** How does the Gardener keep its own coded failures, without private startup or command data, through shared cleanup? */
import type { HttpChildFailurePolicy } from "@idhazh/serve-pipeline-apis/child-failure";
import { z } from "zod";

export const GardenerStartupFailureSchema = z.strictObject({
  event: z.literal("typescript_api_startup_failed"),
  code: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
});

// The code of a failure nothing named: whatever was thrown inside a supervised flow, kept as the cause.
export const UNEXPECTED_FAILURE_CODE = "GARDENER_TASK_FAILED";

export class GardenerTaskError extends Error {
  // The message is our own fixed wording around a code, so it names nothing the process read.
  constructor(readonly code: string, cause?: unknown) {
    super(`Gardener task failed (${code})`, { cause });
    this.name = "GardenerTaskError";
  }
}

export function captureGardenerFailure(): HttpChildFailurePolicy<GardenerTaskError> {
  const capture = (error: unknown, cancelled = false) => error instanceof GardenerTaskError ? error
    : new GardenerTaskError(cancelled ? "CANCELLED" : UNEXPECTED_FAILURE_CODE, error);
  return {
    create: (code, _message, cause) => new GardenerTaskError(code, cause),
    capture,
    async retainCleanup(error, close) {
      try { await close(); }
      catch (cleanup) { return new GardenerTaskError(error.code, new AggregateError([error, cleanup])); }
      return error;
    },
    startup(error) {
      const retained = capture(error);
      return { error: retained, packet: GardenerStartupFailureSchema.parse({
        event: "typescript_api_startup_failed", code: retained.code,
      }) };
    },
    describe: error => ({ code: capture(error).code }),
  };
}
