/** How is a serving reading keyed to its host and turned into tokens a second? */
import type { Row } from '../../data/ledger';
import { finiteCell } from '../rates';

// Writer identities, not tunables. Other serving scopes measure different work.
export const DIGEST_PIPELINE = 'digest';
export const COUNCIL_PIPELINE = 'council';
export const THINKLE_PIPELINE = 'thinkle';
export const SERVE_SUMMARIZER = 'serve-summarizer';
export const SERVE_THINKLE = 'serve-thinkle';
export const MODEL_SERVING = 'model-serving';

export function hostKey(unit: Row[string], run: Row[string], attempt: Row[string]): string | null {
	return typeof unit === 'string' && unit !== '' && typeof run === 'string' && run !== '' &&
		typeof attempt === 'number' && Number.isSafeInteger(attempt) && attempt > 0
		? JSON.stringify([unit, run, attempt])
		: null;
}

export function pairedSpeed(count: Row[string], time: Row[string]): number | null {
	const tokens = finiteCell(count);
	const seconds = finiteCell(time);
	if (tokens === null || !Number.isSafeInteger(tokens) || tokens < 0 || seconds === null || !(seconds > 0)) return null;
	const rate = tokens / seconds;
	return Number.isFinite(rate) ? rate : null;
}
