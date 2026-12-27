/** Which feed results does the canary save, in the shape of the feed-health ledger? */
import {
	FeedHealthRowSchema, type FeedHealthRow
} from '../../../packages/common-contracts/src/schemas/feed-health.schema';
import { deriveUrlKey } from '../../../packages/common-contracts/src/schemas/primitives';
import { DATE, fixtureWriter, YESTERDAY } from './declare-canary-day';
import { fileLedgerWrites } from './run-canary-programs';

function read(
	date: string, run: number, feed: string, outcome: FeedHealthRow['outcome'],
	cells: Partial<Pick<FeedHealthRow, 'status' | 'items' | 'detail' | 'robots_outcome' | 'robots_status' | 'target_attempted'>> = {}
): FeedHealthRow {
	const checkedAt = `${date}T${String(run * 6).padStart(2, '0')}:01:00Z`;
	const robots = cells.robots_outcome === undefined ? 'allowed' : cells.robots_outcome;
	return FeedHealthRowSchema.parse({
		run_id: `${date}-${run}`, date, feed_id: feed, checked_at: checkedAt, outcome,
		robots_status: 200, target_attempted: true, ...cells,
		endpoint_key: deriveUrlKey(`https://${feed}.example.com/feed.xml`),
		robots_outcome: robots, robots_checked_at: robots === null ? null : checkedAt
	});
}

/**
 * One feed of each kind the console tells apart. Two dates, because a feed is
 * rested after five failures and one day of runs cannot reach five.
 */
export function canaryFeedHealth(): FeedHealthRow[] {
	const rows: FeedHealthRow[] = [];
	for (const date of [YESTERDAY, DATE]) {
		for (const run of [1, 2, 3]) {
			rows.push(
				read(date, run, 'canary-steady', 'ok', { status: 200, items: 7 }),
				read(date, run, 'canary-flaky', 'transient', { status: 503, detail: 'read timed out after 20 s' }),
				// Said no in robots.txt: not a failure, and the address was never asked.
				read(date, run, 'canary-polite', 'robots_denied', {
					status: 200, robots_outcome: 'denied', target_attempted: false
				}),
				// Resting, so it was never asked and no robots cell is filled.
				read(date, run, 'canary-quiet', 'skipped', {
					robots_outcome: null, robots_status: null, target_attempted: false
				}),
				// Retired: the results that decided it are older than this window.
				read(date, run, 'canary-retired', 'skipped', {
					detail: 'the address is retired', robots_outcome: null, robots_status: null,
					target_attempted: false
				}),
				// Its robots.txt could not be read, which fails closed.
				read(date, run, 'canary-unruled', 'robots_denied', {
					robots_outcome: 'unreachable', robots_status: 503, target_attempted: false
				})
			);
		}
	}
	// An answer with nothing in it costs the digest as much as a refusal.
	for (const run of [2, 3]) rows.push(read(DATE, run, 'canary-empty', 'ok', { status: 200, items: 0 }));
	rows.push(
		read(DATE, 1, 'canary-empty', 'ok', { status: 200, items: 4 }),
		read(DATE, 1, 'canary-gone', 'permanent', { status: 404, detail: 'not found' })
	);
	return rows;
}

/**
 * One raw file a run, each under the `plan` job of the run it names, because
 * compaction sets aside a raw file whose rows name another run than its writer.
 */
export function fileFeedHealth(state: string): number {
	const rows = canaryFeedHealth();
	const runs = [...new Map(rows.map((row) => [row.run_id, row.date])).entries()].sort();
	return fileLedgerWrites(state, runs.map(([runId, date]) => ({
		ledger: 'feed-health', covers: date, writer: fixtureWriter(runId, { job: 'plan' }),
		rows: rows.filter((row) => row.run_id === runId)
	})));
}
