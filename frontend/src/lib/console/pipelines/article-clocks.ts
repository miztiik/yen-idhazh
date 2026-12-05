/** What work, parked wait and elapsed time did an article actually record? */
import type { Row } from '../../data/ledger';
import { isDay } from '../../data/slice-shapes';
import { finiteCell } from '../rates';

const UTC_INSTANT = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?Z$/;

export function utcInstant(value: Row[string] | undefined): number | null {
	if (typeof value !== 'string' || !UTC_INSTANT.test(value) || !isDay(value.slice(0, 10))) return null;
	const ms = Date.parse(value);
	return Number.isFinite(ms) ? ms : null;
}

export function measuredDuration(value: Row[string] | undefined): number | null {
	const ms = finiteCell(value);
	return ms !== null && ms >= 0 ? ms : null;
}

export function articleClocks(row: Row) {
	const startMs = utcInstant(row.item_started_at);
	const endMs = utcInstant(row.item_ended_at);
	return {
		startMs, endMs,
		elapsedMs: startMs !== null && endMs !== null && endMs >= startMs ? endMs - startMs : null,
		workMs: measuredDuration(row.item_total_ms),
		queueMs: measuredDuration(row.queue_wait_ms)
	};
}
