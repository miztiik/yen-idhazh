/** Which line does the console show for an event, once the run log holds the event whole? */
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

// The file that keeps every event of a job. A job names it where it uploads it, and a process whose output another
// process reads gets none, so each event is kept once.
export const RUN_LOG_ENV = "IDHAZH_RUN_LOG";

/** Append the whole event to the run log, where one is named, and return the line the console shows. */
export function recordEventLine(event: unknown, whole: string = JSON.stringify(event)): string {
  const path = process.env[RUN_LOG_ENV];
  if (path) {
    try {
      mkdirSync(dirname(path), { recursive: true });
      appendFileSync(path, `${whole}\n`, "utf8");
    } catch { /* The console still shows the whole event. */ }
  }
  return whole;
}
