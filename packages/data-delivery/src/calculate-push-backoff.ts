/** Apply the declared exponential delay without exceeding its ceiling. */
import type { PushRetry } from "./safe-persist-data-contract";

export function calculatePushBackoffMs(retry: PushRetry, failures: number): number {
  if (!Number.isSafeInteger(failures) || failures < 1) throw new RangeError("Push failures must be positive");
  return Math.min(
    retry.base_step_seconds * 2 ** Math.min(failures - 1, retry.ceiling_after),
    retry.ceiling_seconds,
  ) * 1000;
}
