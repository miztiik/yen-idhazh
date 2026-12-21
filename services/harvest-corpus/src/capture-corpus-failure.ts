/** Preserve safe process failure codes and cleanup causes without exposing exception text. */
import type { HttpChildFailurePolicy } from "@idhazh/serve-pipeline-apis/child-failure";

class CorpusApiError extends Error {
  constructor(readonly code: string, cause?: unknown) {
    super("Corpus API operation did not complete", { cause });
  }
}

export function captureCorpusFailure(): HttpChildFailurePolicy<CorpusApiError> {
  const capture = (error: unknown, cancelled = false): CorpusApiError => error instanceof CorpusApiError
    ? error : new CorpusApiError(cancelled ? "CORPUS_CANCELLED" : "CORPUS_TASK_FAILED", error);
  return {
    create: (code, _message, cause) => new CorpusApiError(code, cause),
    capture,
    async retainCleanup(error, close) {
      try { await close(); return error; }
      catch (cleanup) { return new CorpusApiError(error.code, new AggregateError([error, cleanup])); }
    },
    startup(error, kind) {
      const retained = capture(error);
      return {
        error: retained,
        packet: { event: `${kind.toLowerCase()}_startup_failed`, code: retained.code, message: retained.message, failure: null },
      };
    },
    describe: error => ({ code: capture(error).code }),
  };
}
