/** Can a failure raised inside one tenant's own call stay with that tenant? */
import { errorName } from "./write-council-events";

// A failure whose own cleanup also failed carries an AggregateError. That is the convention every
// supervised child here uses for "could not be reaped", so the caller cannot vouch that nothing still runs.
function leavesUncleanedChild(error: unknown): boolean {
  const seen = new Set<unknown>();
  for (let current = error; current instanceof Error && !seen.has(current); current = current.cause) {
    if (current instanceof AggregateError) return true;
    seen.add(current);
  }
  return false;
}

/** Name a failure that degrades only its tenant; rethrow one the whole phase cannot survive. */
export function containTenantFailure(error: unknown): string {
  if (leavesUncleanedChild(error)) throw error;
  return errorName(error);
}
