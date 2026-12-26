/** Which feed reads does the run-health record hold, one per feed per run? */
import type { LedgerReach } from '../../data/ledger-reach';
import { coveredDays } from '../../data/slice';
import type { DaySpan, Row } from '../../data/slice-shapes';
import { settled } from '../../feed-health';
import type { RecordRead } from '../recording';
import type { Answer } from './record';

export interface FeedResult {
	runId: string;
	date: string;
	feedId: string;
	checkedAt: string;
	outcome: string;
	status: number | null;
	items: number;
}

export interface FeedInput { results: FeedResult[]; read: RecordRead }

const cell = (value: Row[string] | undefined): string => value === null || value === undefined ? '' : String(value);
const runFeed = (row: FeedResult): string => `${row.runId}\u0000${row.feedId}`;

/** A row with no outcome recorded no read: a feed carried forward, or a check cut short.
 *  It gives way to a read of the same feed in the same run, and otherwise counts as not asked. */
export function feedResults(rows: readonly Row[]): FeedResult[] {
	const found = rows.map((row): FeedResult => ({
		runId: cell(row.run_id), date: cell(row.date), feedId: cell(row.feed_id), checkedAt: cell(row.checked_at),
		outcome: cell(row.outcome), status: cell(row.status) === '' ? null : Number(row.status), items: Number(cell(row.items)) || 0
	}));
	const asked = new Set(found.filter((row) => row.outcome !== '').map(runFeed));
	return settled(found.filter((row) => row.outcome !== '' || !asked.has(runFeed(row)))
		.map((row) => row.outcome === '' ? { ...row, outcome: 'skipped' } : row));
}

export function feedInput(rows: readonly Row[], read: RecordRead): FeedInput {
	return { read, results: feedResults(rows) };
}

/** The days the record's rows reach, from its first day to the newest period that holds one. */
export function rowSpan(reach: LedgerReach): DaySpan | null {
	if (reach.state !== 'ok' || reach.lastRows === null) return null;
	const { last } = coveredDays(reach.lastRows.period, reach.lastRows.covers);
	return { from: reach.first, to: last < reach.through ? last : reach.through };
}

/** How the browser's read went, in the terms the console's build-time readers use.
 *  A window that asked for no days answers `quiet` with no rows of its own. */
export function recordReadOf(reach: LedgerReach, answer: Answer): RecordRead | null {
	if (answer === 'pending') return null;
	if (reach.state === 'unreachable') return { state: 'unreadable', at: null, fault: null };
	if (reach.state !== 'ok' || answer.state === 'missing') return { state: 'not-packed' };
	if (answer.state === 'unreachable') {
		return { state: 'unreadable', at: 'at' in answer ? answer.at : null, fault: 'fault' in answer ? answer.fault : null };
	}
	const found = 'rows' in answer ? answer : { through: null, lostDays: [], setAside: {} };
	return { state: 'read', through: found.through ?? reach.through, first: reach.first, lastRows: reach.lastRows,
		lostDays: found.lostDays, setAside: found.setAside };
}
