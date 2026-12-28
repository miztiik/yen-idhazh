/** Follow observed feed checks, saved rests, and retirement decisions by endpoint. */
import type { Row } from '../../../data/ledger';
import { isDay } from '../../../data/slice-shapes';
import { numberOf, wordOf } from '../record';

export const recordedRun = (row: Row) =>
	typeof row.run_id === 'string' && row.run_id ? `${row.run_id}:${numberOf(row.attempt) ?? 1}` : null;

function checkKey(row: Row): string | null {
	if (typeof row.links !== 'string' || typeof row.checked_at !== 'string' || !Number.isFinite(Date.parse(row.checked_at))) return null;
	const links: unknown = JSON.parse(row.links);
	if (!Array.isArray(links)) return null;
	const link: { traceId?: unknown; spanId?: unknown } | undefined = links[0];
	return typeof link?.traceId === 'string' && typeof link.spanId === 'string' ? `${link.traceId}:${link.spanId}` : null;
}

export function orderedFeedRows(rows: readonly Row[]): Row[] {
	return [...rows].sort((a, b) => wordOf(a.date, '').localeCompare(wordOf(b.date, '')) ||
		(recordedRun(a) ?? '').localeCompare(recordedRun(b) ?? '', 'en', { numeric: true }));
}

export function feedChecks(rows: readonly Row[]): Row[] {
	const seen = new Set<string>();
	return rows.filter((row) => {
		const key = checkKey(row);
		if (key === null || seen.has(key) || row.check_result == null) return false;
		seen.add(key);
		return true;
	});
}

export function feedFailure(row: Row): string | null {
	switch (row.check_result) {
		case 'valid-feed': return row.items === 0 ? 'No entries' : null;
		case 'confirmed-http-failure':
		case 'other-http-failure': return httpReason(row.status);
		case 'timeout': return 'Timed out';
		case 'local-failure': return row.last_failure_code === 'FEED_PARSE_FAILED' ? 'Feed could not be parsed' : 'Local check failed';
		case 'transport-unknown': return 'Network error';
		default: return null;
	}
}

export function httpReason(value: Row[string] | undefined): string {
	return value === 429 ? 'HTTP 429: rate limited' : value === 403 ? 'HTTP 403: forbidden'
		: typeof value === 'number' ? `HTTP ${value}` : 'HTTP failure';
}

export type Recovery = {
	date: string; runId: string | null; feed: string; at: string;
} & (
	| { result: 'Returned with entries' | 'Answered without entries' | 'Entries not recorded'; reason: null }
	| { result: 'Failed check'; reason: string }
);

export function feedRecovery(ordered: readonly Row[]) {
	const latest = new Map<string, Row>();
	const retirements = new Map<string, { feed: string; date: string; time: string; reason: string }>();
	for (const row of ordered) {
		if (typeof row.feed_id !== 'string') continue;
		latest.set(row.feed_id, row);
		if (typeof row.retired_at !== 'string' || !isDay(row.retired_at.slice(0, 10)) || typeof row.endpoint_key !== 'string') continue;
		const id = JSON.stringify([row.feed_id, row.endpoint_key, row.retired_at]);
		retirements.set(id, { feed: row.feed_id, time: row.retired_at, date: row.retired_at.slice(0, 10), reason: wordOf(row.retirement_reason) });
	}

	const episodes = new Map<string, { saved: number; due: number }>();
	const observed = new Set<string>();
	const recoveries: Recovery[] = [];
	// A carried row can repeat a deadline but cannot prove that a request was dispatched.
	const chronology = [...ordered].sort((a, b) => instant(a.checked_at ?? a.availability_updated_at) -
		instant(b.checked_at ?? b.availability_updated_at));
	for (const row of chronology) {
		if (typeof row.feed_id !== 'string' || typeof row.endpoint_key !== 'string' || !isDay(row.date)) continue;
		const endpoint = JSON.stringify([row.feed_id, row.endpoint_key]);
		const key = checkKey(row);
		const at = instant(row.checked_at);
		const held = episodes.get(endpoint);
		if (key !== null && !observed.has(key) && row.check_result != null && row.check_result !== 'interrupted') {
			observed.add(key);
			if (held !== undefined && at > held.saved && at >= held.due && typeof row.checked_at === 'string') {
				const items = numberOf(row.items);
				recoveries.push({
					date: row.date, runId: recordedRun(row), feed: row.feed_id, at: row.checked_at,
					...(row.check_result === 'valid-feed'
						? { result: items === null ? 'Entries not recorded' : items > 0 ? 'Returned with entries' : 'Answered without entries', reason: null }
						: { result: 'Failed check', reason: feedFailure(row) ?? 'Failure reason not recorded' })
				});
				episodes.delete(endpoint);
			}
			if (row.check_result === 'valid-feed' || row.availability === 'retired') episodes.delete(endpoint);
		}
		const saved = instant(row.availability_updated_at ?? row.checked_at);
		const due = instant(row.rest_until);
		if (row.availability === 'resting' && Number.isFinite(due) && saved < due && (!held || saved > held.saved)) {
			episodes.set(endpoint, { saved, due });
		}
	}
	return { latest, retirements: [...retirements.values()].sort((a, b) => b.time.localeCompare(a.time)), recoveries };
}

function instant(value: Row[string] | undefined) {
	const time = typeof value === 'string' ? Date.parse(value) : NaN;
	return Number.isFinite(time) ? time : Infinity;
}
