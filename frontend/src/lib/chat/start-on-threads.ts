/** How many processor threads does a chat step start, and what if they do not start? */
import type { ChatPageSettings, LadderStep } from '../../../../packages/curious-chat/src/declare-chat-config';
import { readThreadFailure, writeThreadFailure } from '../../../../packages/curious-chat/src/keep-thread-failure';
import { browserStorage } from './mark-model-loads';
import type { ThreadPlan } from './set-chat-runtime';

/**
 * On the processor of an isolated page: half the cores the browser reports, as ONNX Runtime counts them,
 * up to the configured most. Otherwise one, and also where more did not start in this browser before.
 */
export function planThreads(
	{ max, start_timeout_ms }: ChatPageSettings['threads'], device: LadderStep['device']
): ThreadPlan {
	const several = device === 'wasm' && globalThis.crossOriginIsolated === true
		&& !readThreadFailure(browserStorage(), navigator.userAgent);
	const count = several ? Math.min(max, Math.ceil((navigator.hardwareConcurrency || 1) / 2)) : 1;
	return { count, startTimeoutMs: start_timeout_ms };
}

/** An error nothing in a worker caught, such as a thread whose script would not load. */
export class UncaughtWorkerError extends Error {}

/** A start on more than one thread whose runtime does not start is tried again on one, in a new worker. */
export async function startOnThreads<T>(plan: ThreadPlan, start: (plan: ThreadPlan) => Promise<T>): Promise<T> {
	try {
		return await start(plan);
	} catch (error) {
		// ONNX Runtime reports a runtime that did not start in these words; a thread that fails to load throws uncaught.
		const threadsFailed = error instanceof UncaughtWorkerError || String(error).includes('no available backend found');
		if (plan.count === 1 || !threadsFailed) throw error;
		console.warn('[chat] More than one processor thread did not start, so one is used.', error);
		const held = await start({ ...plan, count: 1 });
		writeThreadFailure(browserStorage(), navigator.userAgent);
		return held;
	}
}
