/** Keep bounded serving lifecycle events in the existing private runtime log. */
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { runAdmittedServing } from "@idhazh/llama-serving/admitted-task";

type RetainLifecycle = NonNullable<Parameters<typeof runAdmittedServing>[0]["retainLifecycle"]>;

export function retainDigestServingLifecycle(directory: string): RetainLifecycle {
  const path = join(directory, "llama-server.log");
  return event => {
    try { appendFileSync(path, `${JSON.stringify(event)}\n`, { mode: 0o600 }); }
    catch { writeEventLine({ event: "digest_serving_log_unavailable" }); }
  };
}
