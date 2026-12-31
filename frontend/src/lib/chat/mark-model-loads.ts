/** How is a model load marked, so a tab that dies leaves a trace and a live load is not read as one? */
import type { LadderStep } from '../../../../packages/curious-chat/src/declare-chat-config';
import {
	findCrashedSteps,
	forgetLoadMarks,
	markLoadStarted,
	type MarkStorage
} from '../../../../packages/curious-chat/src/keep-load-marks';

// Held while a tab loads a step, so another tab does not take its mark for a crash.
const LOCK_PREFIX = 'idhazh:chat-load:';

/** Steps whose load ended a tab on an earlier visit. */
export async function crashedSteps(ladder: readonly LadderStep[]): Promise<Set<string>> {
	const held = (await navigator.locks?.query())?.held ?? [];
	const loadingNow = held
		.map((lock) => lock.name ?? '')
		.filter((name) => name.startsWith(LOCK_PREFIX))
		.map((name) => name.slice(LOCK_PREFIX.length));
	return findCrashedSteps(browserStorage(), ladder, new Set(loadingNow));
}

export function forgetCrashedSteps(): void {
	forgetLoadMarks(browserStorage());
}

/** Runs one step's load marked and locked, and answers with the commit this device remembers for it. */
export async function loadMarked<T extends { revision: string | null }>(
	step: LadderStep, load: () => Promise<T>
): Promise<T> {
	let mark = markLoadStarted(browserStorage(), step);
	// Closing or leaving the page is not a crash, nor is a phone closing a tab in the background.
	const leave = () => mark.undo();
	const hide = () => {
		mark.undo();
		if (!document.hidden) mark = markLoadStarted(browserStorage(), step);
	};
	addEventListener('pagehide', leave);
	document.addEventListener('visibilitychange', hide);
	try {
		const loaded = navigator.locks
			? await navigator.locks.request(`${LOCK_PREFIX}${step.id}`, { mode: 'shared' }, load)
			: await load();
		return { ...loaded, revision: mark.loaded(loaded.revision) };
	} catch (error) {
		mark.undo();
		throw error;
	} finally {
		removeEventListener('pagehide', leave);
		document.removeEventListener('visibilitychange', hide);
	}
}

/** Marked the same way while it answers, so a model that closes the tab mid-answer is not loaded again. */
export async function answerMarked<T>(step: LadderStep, work: () => Promise<T>): Promise<T> {
	return (await loadMarked(step, async () => ({ revision: null, value: await work() }))).value;
}

/** Reading `localStorage` throws where the browser blocks it; then nothing is remembered. */
export function browserStorage(): MarkStorage {
	try {
		return localStorage;
	} catch {
		return { getItem: () => null, setItem: () => {} };
	}
}
