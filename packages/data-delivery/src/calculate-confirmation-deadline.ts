/** Until when may a check of a push wait? The job's deadline, and never less than the declared minimum. */
import type { PushRetry } from "./safe-persist-data-contract";

export function calculateConfirmationDeadline(retry: PushRetry, deadline: number): number {
  return Math.max(deadline, performance.now() + retry.minimum_confirm_seconds * 1000);
}
