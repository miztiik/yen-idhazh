/** Keep the last good reading and expose a failed same-window attempt separately. */
import { partialCoverage } from '../../data/slice-shapes';
import type { Answer } from '../voices/record';

export function hardwareReadingFault(answer: Answer): boolean {
	return answer !== 'pending' && (answer.state === 'missing' || answer.state === 'unreachable' ||
		('coverage' in answer && partialCoverage(answer.coverage)) ||
		('lostDays' in answer && (answer.lostDays.length > 0 || Object.keys(answer.setAside).length > 0)));
}

export interface RetainedReading<T> {
	readonly displayed: T;
	readonly failedAttempt: T | null;
}

export function settleHardwareReading<T>(
	held: RetainedReading<T> | undefined, next: T, failed: (answer: T) => boolean
): RetainedReading<T> {
	return held !== undefined && !failed(held.displayed) && failed(next)
		? { displayed: held.displayed, failedAttempt: next }
		: { displayed: next, failedAttempt: null };
}
