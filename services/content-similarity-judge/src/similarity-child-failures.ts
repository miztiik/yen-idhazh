/** Keep process supervision failures coded without exposing judge inputs. */
import type { HttpChildFailure, HttpChildFailurePolicy } from "@idhazh/serve-pipeline-apis/child-failure";

class SimilarityChildFailure extends Error implements HttpChildFailure {
  constructor(readonly code: string, message: string, cause?: unknown) { super(message, { cause }); }
}

export function similarityChildFailures(): HttpChildFailurePolicy<SimilarityChildFailure> {
  const capture = (error: unknown, cancelled = false) => error instanceof SimilarityChildFailure ? error
    : new SimilarityChildFailure(cancelled ? "SIMILARITY_CANCELLED" : "SIMILARITY_API_FAILED",
      "Similarity worker did not complete", error);
  return {
    create: (code, message, cause) => new SimilarityChildFailure(code, message, cause),
    capture,
    async retainCleanup(error, close) {
      try { await close(); return error; }
      catch (cleanup) {
        return new SimilarityChildFailure(error.code, error.message,
          new AggregateError([error, cleanup], "Similarity worker cleanup failed"));
      }
    },
    startup(error, kind) {
      const code = capture(error).code;
      return { error: capture(error), packet: {
        event: `${kind.toLowerCase()}_startup_failed`, code, message: "Similarity worker did not start", failure: null,
      } };
    },
    describe: error => ({ code: capture(error).code }),
  };
}
