/** How many processor threads does a chat step start, and what if they do not start? */
import type { BrowserChatSettings, LadderStep } from "./declare-chat-config";
import { readThreadFailure, writeThreadFailure } from "./keep-thread-failure";

/** The processor threads a runtime starts, and how long a start on more than one may take. */
export interface ThreadPlan {
  count: number;
  startTimeoutMs: number;
}

/** What the page's browser says about running threads. */
export interface ThreadBrowser {
  isolated: boolean;
  cores: number;
  userAgent: string;
  storage: Pick<Storage, "getItem" | "setItem">;
}

/** An error nothing in a worker caught, such as a thread whose script would not load. */
export class UncaughtWorkerError extends Error {}

/**
 * On the processor of an isolated page: half the cores, as ONNX Runtime counts them, up to the configured
 * most. Otherwise one, and also where more did not start in this browser before.
 */
export function planThreads(
  { max, start_timeout_ms }: BrowserChatSettings["threads"], device: LadderStep["device"], browser: ThreadBrowser,
): ThreadPlan {
  const several = device === "wasm" && browser.isolated && !readThreadFailure(browser.storage, browser.userAgent);
  const count = several ? Math.min(max, Math.ceil(browser.cores / 2)) : 1;
  return { count, startTimeoutMs: start_timeout_ms };
}

/** A start on more than one thread whose runtime does not start is tried again on one, in a new worker. */
export async function startOnThreads<T>(
  plan: ThreadPlan, browser: ThreadBrowser, start: (plan: ThreadPlan) => Promise<T>,
): Promise<T> {
  try {
    return await start(plan);
  } catch (error) {
    // ONNX Runtime reports a runtime that did not start in these words; a thread that fails to load throws uncaught.
    const threadsFailed = error instanceof UncaughtWorkerError || String(error).includes("no available backend found");
    if (plan.count === 1 || !threadsFailed) throw error;
    console.warn("[chat] More than one processor thread did not start, so one is used.", error);
    const held = await start({ ...plan, count: 1 });
    writeThreadFailure(browser.storage, browser.userAgent);
    return held;
  }
}
