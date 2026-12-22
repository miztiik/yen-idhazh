/** Name the draw's own failures and tell an ordinary one from unsafe ownership or cleanup. */
export class ClusterDrawIntegrityError extends Error {}

/** The helper sent no reply within the committed request limit. */
export class ClusterDrawTimeout extends Error {}

export function isFatalClusterDrawFailure(error: unknown): boolean {
  const seen = new Set<Error>();
  while (error instanceof Error) {
    if (error instanceof AggregateError || error instanceof ClusterDrawIntegrityError || seen.has(error)) return true;
    seen.add(error);
    // Native supervision codes are protocol identities, not tunable policy.
    if ("code" in error && typeof error.code === "string"
      && (error.code === "ENCODER_CANCELLED" || error.code === "ENCODER_CALLER_FORCED_EXIT"
        || error.code === "ENCODER_EVIDENCE_INCOMPLETE" || /_(?:SHUTDOWN|REAP|DIAGNOSTICS)_TIMEOUT$/.test(error.code))) {
      return true;
    }
    error = error.cause;
  }
  return false;
}
