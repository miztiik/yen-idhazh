import { expect, test } from '@playwright/test';
import { ENCODER_DIMENSIONS } from '../src/lib/assist/encoder';
import { dateInRange, monthsInRange, type MonthIndex, windowStart } from '../src/lib/assist/month';
import { decodeVectorAt, rank, readScope, searchedDays } from '../src/lib/assist/search';
import { plural } from '../src/lib/format';
import { monthShard } from './support/month-shard';

/**
 * How far back does a search actually reach?
 *
 * The scope used to be "the newest month shard", which is a calendar boundary
 * rather than a window. On the last day of a month that reads 31 days; on the
 * first day of the next one it reads a single day, and the reader who gets
 * nothing back cannot tell that from "we never published it". This file holds
 * the rule that ends the collapse.
 *
 * Pure, and driven in Node rather than in a page, because the canary build
 * publishes one month and a rule about two months cannot show up in it -
 * the same reason `frontend/src/lib/day-shape.ts` is unit-tested here
 * (`docs/how-to/run-the-gates.md`).
 *
 * The corpus is a generated `2026-08` shard (`support/month-shard.ts`), split
 * in two: its newest day becomes a one-day September shard and everything
 * before it stays as August. The query is one item's own vector, so retrieval
 * is checked without an encoder.
 */

/** Eleven days of three stories, parsed the way a browser parses a shard. */
function august() {
	return monthShard('2026-08', 11, 3);
}

/** Two shards whose newest holds exactly one day. The shape 1 September has. */
function twoMonths(): { newest: MonthIndex; previous: MonthIndex; vectors: Int8Array } {
	const { index, vectors } = august();
	const dates = [...new Set(index.entries.map((entry) => entry.date))].sort().reverse();
	expect(dates.length, 'the shard holds one day, so it cannot be split').toBeGreaterThan(
		1
	);

	const last = dates[0]!;
	const newest: MonthIndex = {
		...index,
		month: '2026-09',
		entries: index.entries
			.filter((entry) => entry.date === last)
			.map((entry) => ({ ...entry, date: '2026-09-01' }))
	};
	const previous: MonthIndex = {
		...index,
		month: '2026-08',
		entries: index.entries.filter((entry) => entry.date !== last)
	};
	return { newest, previous, vectors };
}

test('a search reaches past the newest month when that month holds one day', async () => {
	const { newest, previous, vectors } = twoMonths();
	const shards = new Map([
		['2026-09', newest],
		['2026-08', previous]
	]);
	const load = async (month: string): Promise<MonthIndex | null> => shards.get(month) ?? null;

	// One story from the previous month, and its own vector as the question. It
	// scores 1.0 against itself, so a miss can only be a scope that never read it.
	const target = previous.entries.find((entry) => entry.vector !== null && entry.vector !== undefined);
	expect(target, 'no entry in the previous month carries a vector').toBeDefined();
	const query = decodeVectorAt(vectors, target!.vector!, ENCODER_DIMENSIONS, previous.scale);
	expect(query, 'the target vector did not decode').not.toBeNull();

	const read = await readScope(['2026-09', '2026-08'], { months: 1, minDays: 7 }, load);
	const days = searchedDays(read);

	const hits = rank(
		read.map((index) => ({ index, vectors })),
		query!,
		{ limit: 10, minScore: 0.35 }
	);
	const found = hits.map((hit) => hit.entry.item_id);

	expect(
		found,
		`the search read ${read.map((index) => index.month).join(', ')} covering ` +
			`${plural(days.length, 'day', 'days')}, so ${target!.item_id} from 2026-08 was out of reach`
	).toContain(target!.item_id);
});

test('the scope stops at one extra shard, so a search costs at most one more fetch', async () => {
	const { newest, previous } = twoMonths();
	const asked: string[] = [];
	const shards = new Map([
		['2026-09', newest],
		['2026-08', previous],
		['2026-07', previous],
		['2026-06', previous]
	]);
	const load = async (month: string): Promise<MonthIndex | null> => {
		asked.push(month);
		return shards.get(month) ?? null;
	};

	const read = await readScope(
		['2026-09', '2026-08', '2026-07', '2026-06'],
		{ months: 1, minDays: 7 },
		load
	);

	expect(asked, 'a thin newest month may cost one extra fetch and no more').toEqual([
		'2026-09',
		'2026-08'
	]);
	expect(read.map((index) => index.month)).toEqual(['2026-09', '2026-08']);
});

test('a month that already covers the floor is read on its own', async () => {
	const { index, vectors } = august();
	const asked: string[] = [];
	const load = async (month: string): Promise<MonthIndex | null> => {
		asked.push(month);
		return month === '2026-08' ? index : null;
	};

	// The shard's own day count is the floor this has to clear.
	const days = searchedDays([index]).length;
	const read = await readScope(['2026-08', '2026-07'], { months: 1, minDays: days }, load);

	expect(asked, 'a month that covers the floor must not fetch a second one').toEqual(['2026-08']);
	expect(read.map((shard) => shard.month)).toEqual(['2026-08']);
	expect(vectors.length).toBeGreaterThan(0);
});

/** Initial browsing selects its recent dates through the same range rule as search. */

test('the browse window fetches only the months it can hold a story from, newest first', () => {
	// Four months on disk, newest first, the way `indexMonths()` hands them over.
	const months = ['2026-09', '2026-08', '2026-07', '2026-06'];

	// A seven-day window on the third of a month reaches back over the boundary
	// into the previous month, and no further - two files fetched, not four. This
	// is the bound: yesterday's loop walked to '2026-06' to fill a page.
	expect(monthsInRange(months, { from: windowStart('2026-09-03', 7), to: '2026-09-03' }))
		.toEqual(['2026-09', '2026-08']);

	// A one-day window is the anchor day alone, so it is the anchor's month alone.
	expect(monthsInRange(months, { from: windowStart('2026-09-03', 1), to: '2026-09-03' }))
		.toEqual(['2026-09']);

	// A ninety-day window from early September reaches back into June, so all four.
	expect(monthsInRange(months, { from: windowStart('2026-09-03', 90), to: '2026-09-03' })).toEqual([
		'2026-09',
		'2026-08',
		'2026-07',
		'2026-06'
	]);
});

test('the browse window never returns a month the archive does not hold', () => {
	// The window reaches back to April, but only these three months were published.
	// A month absent from disk costs no request, because it is never in the result.
	expect(monthsInRange(['2026-08', '2026-07', '2026-06'], {
		from: windowStart('2026-08-20', 120), to: '2026-08-20'
	})).toEqual([
		'2026-08',
		'2026-07',
		'2026-06'
	]);

	// And a month newer than the anchor is never in reach - the anchor is the
	// newest published day, so nothing after it can hold a story yet.
	expect(monthsInRange(['2026-09', '2026-08'], {
		from: windowStart('2026-08-20', 30), to: '2026-08-20'
	})).toEqual(['2026-08']);
});

test('the browse window counts back inclusive of the anchor day', () => {
	// A thirty-day window ending 2026-08-20 opens on 2026-07-22: thirty days
	// counting the anchor itself, not thirty before it.
	expect(windowStart('2026-08-20', 30)).toBe('2026-07-22');
	expect(windowStart('2026-08-20', 1)).toBe('2026-08-20');

	// The arithmetic is real dates across a year boundary, not string subtraction.
	expect(windowStart('2026-01-05', 10)).toBe('2025-12-27');
});

test('archive dates select older registered months and include both UTC boundaries', () => {
	const range = { from: '2026-07-31', to: '2026-08-01' };
	expect(monthsInRange(['2026-11', '2026-08', '2026-07', '2026-06'], range))
		.toEqual(['2026-08', '2026-07']);
	expect(dateInRange('2026-07-31', range)).toBe(true);
	expect(dateInRange('2026-08-01', range)).toBe(true);
	expect(dateInRange('2026-07-30', range)).toBe(false);
	expect(dateInRange('2026-08-02', range)).toBe(false);
	expect(monthsInRange(['2026-11', '2026-07'], { from: '', to: '' }))
		.toEqual(['2026-11', '2026-07']);
});

test('an archive date excludes stronger out-of-range stories before the result cap', () => {
	const { index, vectors } = august();
	const target = index.entries.find((entry) => entry.vector !== null)!;
	const query = decodeVectorAt(vectors, target.vector!, index.dimensions, index.scale)!;
	const eligible = { ...target, item_id: 'world-eligible', date: '2026-08-10' };
	const candidates = {
		...index,
		entries: [
			{ ...target, item_id: 'world-outside-first', date: '2026-08-11' },
			{ ...target, item_id: 'world-outside-second', date: '2026-08-11' },
			eligible
		]
	};
	expect(rank([{ index: candidates, vectors }], query, {
		limit: 1, minScore: 0.35, range: { from: '2026-08-10', to: '2026-08-10' }
	}).map((hit) => hit.entry.item_id)).toEqual([eligible.item_id]);
});

test('a late winner and exact ties survive the result cap', () => {
	const { index } = monthShard('2026-08', 3, 1);
	const entries = index.entries.map((entry, position) => ({
		...entry,
		date: '2026-08-01',
		item_id: ['beta', 'alpha', 'winner'][position]!,
		vector: position * index.dimensions
	}));
	const vectors = new Int8Array(3 * index.dimensions);
	vectors.set([100, 90], 0);
	vectors.set([100, 90], index.dimensions);
	vectors.set([127, 0], 2 * index.dimensions);
	const query = new Array<number>(index.dimensions).fill(0);
	query[0] = 1;
	const month = { ...index, entries };

	expect(rank([{ index: month, vectors }], query, { limit: 1, minScore: 0 })
		.map((hit) => hit.entry.item_id)).toEqual(['winner']);
	expect(rank([{ index: month, vectors }], query, { limit: 2, minScore: 0 })
		.map((hit) => hit.entry.item_id)).toEqual(['winner', 'alpha']);
});
