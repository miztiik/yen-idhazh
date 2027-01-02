/** Whose publisher each article takes, how each day ranks them, and which days stand out. */
import { expect, test } from '@playwright/test';
import { articleSlots } from '../src/lib/console/voices/article-mix';
import { withPublishers } from '../src/lib/console/voices/publisher-articles';
import { publisherBreadth } from '../src/lib/console/voices/publisher-breadth';
import { mixKey, mixSeries } from '../src/lib/console/voices/slot-mix';
import { topPublishersChart } from '../src/lib/console/voices/top-publishers';
import type { Row } from '../src/lib/data/slice-shapes';

const date = (day: number) => `2026-12-0${day}`;
const articles = (day: number, count: number, publisher: string | null, tag = publisher ?? 'unnamed'): Row[] =>
	Array.from({ length: count }, (_, index) =>
		({ date: date(day), run_id: `${date(day)}-1`, item_id: `${tag}-${day}-${index}`, publisher_id: publisher }));

test('a publication takes the publisher its own run selected for that address', () => {
	const run = `${date(1)}-1`;
	const published: Row[] = [
		{ run_id: run, url_key: 'one' }, { run_id: run, url_key: 'two' }, { run_id: `${date(1)}-2`, url_key: 'three' }
	];
	const selected: Row[] = [
		{ run_id: run, url_key: 'one', publisher_id: 'alpha' }, { run_id: run, url_key: 'three', publisher_id: 'beta' }
	];
	expect(withPublishers(published, selected).map((row) => row.publisher_id)).toEqual(['alpha', null, null]);
});

test('each day ranks its own publishers and blanks a day that names too few', () => {
	const rows = [
		...articles(1, 3, 'alpha'), ...articles(1, 2, 'beta'), ...articles(1, 1, 'gamma'), ...articles(1, 1, null),
		...articles(2, 4, 'delta'), ...articles(2, 1, 'alpha'),
		...articles(3, 1, 'alpha'), ...articles(3, 9, null)
	];
	const slots = articleSlots(rows, [date(1), date(2), date(3)], 'day');
	const chart = topPublishersChart(slots, 2, 5, 80, { alpha: 'Alpha' });
	expect(chart.parts.map((part) => [part.names, part.counts])).toEqual([
		[['Alpha', 'delta', ''], [3, 4, 0]], [['beta', 'Alpha', ''], [2, 1, 0]]
	]);
	expect(chart.aside).toEqual([
		{ label: 'All other publishers', counts: [1, 0, 0] }, { label: 'Publisher not recorded', counts: [1, 0, 0] }
	]);
	expect(chart.headline.values.map((value) => value === null ? null : Math.round(value))).toEqual([71, 100, null]);
	const bars = mixSeries(chart, slots, 5, String);
	// A bar reaches the share the headline prints, out of every article in the slot.
	expect(slots.map((_, index) => Math.round(bars.reduce((sum, bar) => sum + (bar.points[index].value ?? 0), 0))))
		.toEqual([71, 100, 0]);
	expect(mixKey(chart, 1, 5, String).groups[0].map(({ label, value }) => `${label} ${value}`))
		.toEqual(['1. delta 4 (80%)', '2. Alpha 1 (20%)']);
	expect(mixKey(chart, 2, 5, String).note).toBe('Not recorded');
});

test('breadth flags days beyond one spread of earlier counted days, never the open day', () => {
	const counts = [4, 5, 6, 5, 9, 1, null, 5, 20];
	const rows = counts.flatMap((publishers, index) => publishers === null ? articles(index + 1, 2, null)
		: Array.from({ length: publishers }, (_, at) => articles(index + 1, 1, `p${at}`)).flat());
	const days = articleSlots(rows, counts.map((_, index) => date(index + 1)), 'day');
	const read = publisherBreadth(days, date(9), { history: 5, minimum: 3, multiplier: 1, minIdentifiedPct: 90 });
	expect(read.map(({ publishers, baseline }) => [publishers, baseline && [baseline.side, baseline.priorCount]])).toEqual([
		[4, null], [5, null], [6, null], [5, [null, 3]], [9, ['high', 4]], [1, ['low', 5]], [null, null],
		[5, [null, 5]], [20, null]
	]);
});
