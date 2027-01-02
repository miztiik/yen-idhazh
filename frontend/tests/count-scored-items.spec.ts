import { expect, test } from '@playwright/test';
import { countScoredItems } from '../src/lib/console/count-scored-items';
import { evalDays, type DayScoredCounts, type EvalInput } from '../src/lib/console/eval-instruments';
import { modelWork } from '../src/lib/server/model-work';
import type { DigestDay } from '../src/lib/payload/types';

/**
 * The Summaries card counts distinct published items the checker scored, not
 * score-ledger rows.
 *
 * Checked in plain Node against literals: which score rows count for one
 * published day, and that `modelWork` takes that count where it has one and
 * falls back to the row count where it does not. Every measurement
 * distribution still reads every row, so a re-score still counts twice where a
 * median means it to.
 */

function publishedDay(items: Record<string, unknown>[], runs: Record<string, unknown>[] = []) {
	return { items, runs } as unknown as DigestDay;
}

test('each published item counts once, and a score for a dropped item counts for nothing', () => {
	// Rows published before 2026-08-25 carry no `updated_by_run` key at all.
	const day = publishedDay([{ item_id: 'a' }, { item_id: 'b', updated_by_run: null }]);
	expect(countScoredItems(day, [
		{ item_id: 'a', run_id: 'r-1' },
		{ item_id: 'a', run_id: 'r-2' },
		{ item_id: 'b', run_id: 'r-1' },
		{ item_id: 'dropped', run_id: 'r-1' }
	])).toBe(2);
});

test('an item a later run rewrote counts only when that run scored it', () => {
	const day = publishedDay(
		[{ item_id: 'a', updated_by_run: 2 }, { item_id: 'b', updated_by_run: 2 }],
		[{ n: 1, run_id: 'r-1' }, { n: 2, run_id: 'r-2' }]
	);
	expect(countScoredItems(day, [
		{ item_id: 'a', run_id: 'r-1' },
		{ item_id: 'b', run_id: 'r-1' },
		{ item_id: 'b', run_id: 'r-2' }
	])).toBe(1);
});

// --- the reducers take the published count where they are handed one --------

const DATE = '2026-08-29';

/**
 * A day whose ledger holds more rows than the day published: item `a` re-scored
 * under a second stamp (two rows, one item), and item `gone` scored then
 * dropped (a row for an item no published day holds). Four rows, three distinct
 * ids, and two distinct items published.
 */
const ROWS: EvalInput[] = [
	{ date: DATE, item_id: 'a', hhem: '0.9' },
	{ date: DATE, item_id: 'a', hhem: '0.7' },
	{ date: DATE, item_id: 'b', hhem: '0.5' },
	{ date: DATE, item_id: 'gone', hhem: '0.3' }
];

const COUNTED = new Map<string, DayScoredCounts>([
	[DATE, { scored: 2 }]
]);

test('evalDays reads every row, so a re-score counts twice in a median', () => {
	const [day] = evalDays(ROWS);
	// Four hhem readings for three distinct items: the re-scored one counts twice.
	expect(day.matched).toBe(4);
});

const SCORES: Record<string, string>[] = ROWS.map((row) => ({ ...row, model_id: 'm' })) as Record<
	string,
	string
>[];

test('modelWork without a count reports the ledger row count', () => {
	const [row] = modelWork(SCORES, []);
	expect(row.kind).toBe('day');
	if (row.kind === 'day') expect(row.day.summaries).toBe(4);
});

test('modelWork with a count reports the distinct-published count', () => {
	const [row] = modelWork(SCORES, [], COUNTED);
	expect(row.kind).toBe('day');
	if (row.kind === 'day') expect(row.day.summaries).toBe(2);
});

test('modelWork keeps null summaries for a day the scorer never ran', () => {
	// A day with a summarize timing but no score row: the count would say zero
	// distinct scored, but the panel means "the scorer never ran", which a zero
	// cannot say. Null is preserved whether or not a count is handed in.
	const health: Record<string, string>[] = [{ date: DATE, summarize_ms: '1200' }];
	const zero = new Map<string, DayScoredCounts>([
		[DATE, { scored: 0 }]
	]);
	const [row] = modelWork([], health, zero);
	expect(row.kind).toBe('day');
	if (row.kind === 'day') expect(row.day.summaries).toBeNull();
});
