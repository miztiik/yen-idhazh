/** Which feeds failed most often by UTC day when article evidence is unavailable? */
import { windowOfDays } from '../../charts/viewport';
import { daysBetween } from '../../data/slice';
import { failing, preserves } from '../../feed-health';
import { plural } from '../../format';
import { FEED_READS, readKind } from './failing-feed-counts';
import type { FeedInput, FeedResult } from './feed-record';

function failureReason(row: FeedResult): string {
	if (row.outcome === 'ok') return 'answered with no entries';
	const reason = row.outcome === 'blocked' ? 'feed access was blocked' :
		row.outcome === 'permanent' ? 'permanent error' : 'temporary error';
	return row.status === null ? reason : `${reason}, HTTP ${row.status}`;
}

/** One feed's reads on one UTC day, named by the worst of them; null where none was recorded. */
function readDay(rows: readonly FeedResult[]) {
	if (rows.length === 0) return null;
	const failed = rows.filter(failing);
	return {
		kind: FEED_READS[Math.max(...rows.map((row) => FEED_READS.indexOf(readKind(row))))]!,
		failed: failed.length,
		reads: rows.filter((row) => !preserves(row)).length,
		reasons: [...new Set(failed.map(failureReason))].sort()
	};
}

export const failedDaysText = (row: { failedDays: number; observedDays: number }): string =>
	`${row.failedDays} of ${plural(row.observedDays, 'day', 'days')} checked had failures`;
export const failedReadsText = (row: { failedReads: number; reads: number }): string =>
	`${row.failedReads} of ${plural(row.reads, 'recorded read', 'recorded reads')} failed.`;

export function feedFailurePreview({ read, results }: FeedInput, publishedOn: string, days: number, limit: number) {
	if (read.state !== 'read') return { state: read.state } as const;
	const through = read.through < publishedOn ? read.through : publishedOn;
	const { start, end } = windowOfDays(through, days, 'right');
	const rowsByFeed = new Map<string, FeedResult[]>();
	const recordedDays = new Set<string>();
	const runs = new Set<string>();
	for (const row of results) {
		if (row.date < start || row.date > end) continue;
		recordedDays.add(row.date);
		runs.add(row.runId);
		const rows = rowsByFeed.get(row.feedId);
		if (rows) rows.push(row);
		else rowsByFeed.set(row.feedId, [row]);
	}
	const asksByFeed = [...rowsByFeed]
		.map(([id, rows]) => [id, rows.filter((row) => !preserves(row))] as const)
		.filter(([, asks]) => asks.length > 0);
	const failures = asksByFeed.flatMap(([id, asks]) => {
		const failed = asks.filter(failing);
		if (failed.length === 0) return [];
		const failedDays = [...new Set(failed.map((row) => row.date))].sort();
		const last = failedDays[failedDays.length - 1];
		const reasons = [...new Set(failed.filter((row) => row.date === last).map(failureReason))].sort();
		return [{
			id, last, reasons, failedDays: failedDays.length, observedDays: new Set(asks.map((row) => row.date)).size,
			failedReads: failed.length, reads: asks.length
		}];
	}).sort((a, b) => b.failedDays - a.failedDays || a.id.localeCompare(b.id));
	const calendar = daysBetween(start, end);
	const preview = failures.slice(0, limit).map((failure) => {
		const rows = rowsByFeed.get(failure.id)!;
		return { ...failure, byDay: calendar.map((date) => readDay(rows.filter((row) => row.date === date))) };
	});
	const more = failures.slice(limit);
	const cutoff = preview.at(-1)?.failedDays ?? null;
	const lost = read.lostDays.filter((day) => day >= start && day <= end);
	const setAside = Object.values(read.setAside).reduce((sum, count) => sum + count, 0);
	return {
		state: 'read' as const, start, end, days, publishedOn, calendar, recordedDays: recordedDays.size, lost, setAside,
		partial: end < publishedOn || recordedDays.size < days || lost.length > 0 || setAside > 0,
		checked: asksByFeed.length, runs: runs.size, failed: failures.length, preview, more, cutoff,
		tied: more.filter((row) => row.failedDays === cutoff).length,
		moreFailedReads: more.reduce((sum, row) => sum + row.failedReads, 0)
	};
}
