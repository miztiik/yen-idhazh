/** Did more than one processor thread fail to start in this browser? */
import { z } from "zod";

export const THREAD_FAILURE_KEY = "idhazh:chat-threads-failed";
export const THREAD_FAILURE_VERSION = "2026-12-31";
export const THREAD_FAILURE_CHANGELOG = [{
  version: "2026-12-31",
  change: "Declare the record: the browser whose threads did not start.",
  why: "That browser starts on one thread next time; an updated one tries more again.",
}] as const;

export const ThreadFailureSchema = z.strictObject({
  version: z.literal(THREAD_FAILURE_VERSION),
  user_agent: z.string(),
});

/** False for a missing, unreadable or older record, and for another browser's. */
export function readThreadFailure(storage: Pick<Storage, "getItem">, userAgent: string): boolean {
  try {
    const parsed = ThreadFailureSchema.safeParse(JSON.parse(storage.getItem(THREAD_FAILURE_KEY) ?? "null"));
    return parsed.success && parsed.data.user_agent === userAgent;
  } catch {
    return false;
  }
}

export function writeThreadFailure(storage: Pick<Storage, "setItem">, userAgent: string): void {
  try {
    storage.setItem(THREAD_FAILURE_KEY,
      JSON.stringify({ version: THREAD_FAILURE_VERSION, user_agent: userAgent }));
  } catch {
    // A full or blocked store only means the next visit tries more threads again.
  }
}
