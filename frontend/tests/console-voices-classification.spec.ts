/** What the Voices article mix panels count, stack and decline to state. */
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import taxonomy from '../../config/taxonomy.json' with { type: 'json' };
import { classificationQuery } from '../src/lib/console/queries/voices';
import { articleSlots } from '../src/lib/console/voices/article-mix';
import { kindChart, sectionCharts, sentimentChart, stanceCharts, tagCharts } from '../src/lib/console/voices/classification';
import { countStillGrowing, mixKey } from '../src/lib/console/voices/slot-mix';
import { topVoicesChart } from '../src/lib/console/voices/top-voices';
import type { Row } from '../src/lib/data/slice-shapes';

const DAY = '2026-12-22';
const activeAxes = taxonomy.stance_axes.filter((axis) => axis.status === 'active');
const axisOf = (id: string) => activeAxes.find((axis) => axis.id === id)!;
const row = (cells: Row): Row => ({ date: DAY, run_id: `${DAY}-1`, item_id: 'a', outcome: 'ok', ...cells });
const articles = (count: number, cells: Row, id: string): Row[] =>
	Array.from({ length: count }, (_, index) => row({ ...cells, item_id: `${id}-${index}` }));
const day = (rows: Row[], calendar: string[] = [DAY]) => articleSlots(rows, calendar, 'day');

test('a UTC day counts a re-filed article once, as its newest run filed it', () => {
	const rows = [
		row({ run_id: `${DAY}-10`, article_kind: 'opinion' }),
		row({ run_id: `${DAY}-2`, article_kind: 'report' })
	];
	expect(day(rows)[0].rows.map((entry) => entry.article_kind)).toEqual(['opinion']);
	expect(articleSlots(rows, [DAY], 'run').map((slot) => slot.rows.length)).toEqual([1, 1]);
});

test('kind bars split only articles with a kind, and no share is stated below the floor', () => {
	const rows = [...articles(5, { article_kind: 'opinion' }, 'o'), row({ item_id: 'u', article_kind: null })];
	const kinds = kindChart(day(rows, ['2026-12-21', DAY]), 5);
	expect(kinds.parts[0].label).toBe('Opinion');
	expect(kinds.drawn).toEqual([0, 5]);
	expect(kinds.aside).toEqual([{ label: 'Unclassified', counts: [0, 1] }]);
	expect(kinds.headline).toEqual({ label: 'Opinion share', unit: 'share', values: [null, 100] });
	expect(mixKey(kindChart(day([row({ article_kind: 'report' })]), 5), 0, 5, String).note)
		.toBe('Too few to split: 1 article with a kind, and a share needs 5.');
});

test('top voices are the sources with the most articles, counted beside every other voice', () => {
	const rows = [
		...articles(4, { source_id: 'alpha' }, 'a'), ...articles(3, { source_id: 'beta' }, 'b'),
		...articles(1, { source_id: 'gamma' }, 'g'),
		...articles(3, { source_id: 'delta', date: '2026-12-21', run_id: '2026-12-21-1' }, 'd'),
		row({ source_id: 'alpha', item_id: 'a-0', run_id: `${DAY}-2` })
	];
	const top = topVoicesChart(day(rows, ['2026-12-21', DAY]), 2, 5);
	expect(top.parts.map((part) => [part.label, part.counts])).toEqual([['alpha', [0, 4]], ['beta', [0, 3]]]);
	expect(top.aside).toEqual([{ label: 'All other voices', counts: [3, 1] }]);
	expect(top.headline).toEqual({ label: 'Share from the top 2', unit: 'share', values: [null, 87.5] });
	expect(mixKey(top, 1, 5, String).groups.map((group) => group.map(({ label, value }) => `${label} ${value}`)))
		.toEqual([['alpha 4 (50%)', 'beta 3 (38%)'], ['All other voices 1 of 8']]);
});

test('sentiment stacks positive under negative and counts the rest beside the bars', () => {
	const rows = [
		...articles(3, { sentiment: 'positive' }, 'p'), ...articles(2, { sentiment: 'negative' }, 'n'),
		...articles(4, { sentiment: 'neutral' }, 'u'), row({ item_id: 'x', sentiment: null })
	];
	const sentiment = sentimentChart(day(rows), 5);
	expect(sentiment.parts.map((part) => part.label)).toEqual(['Positive', 'Negative']);
	expect(sentiment.aside.map((entry) => [entry.label, entry.counts[0]])).toEqual([['Neutral', 4], ['Unclassified', 1]]);
	expect(sentiment.headline.values).toEqual([60]);
	expect(sentimentChart(day([...rows, row({ item_id: 'm', sentiment: 'mixed' })]), 5).parts.map((part) => part.label))
		.toEqual(['Positive', 'Mixed', 'Negative']);
});

test('a stance axis is charted once it holds enough positions, and is only counted before that', () => {
	const borders = axisOf('stance-on-borders');
	const change = axisOf('stance-on-change');
	const rows = [
		...articles(5, { stance_on_borders: borders.poles[0].id, stance_on_change: change.decline_id }, 'b'),
		row({ item_id: 'c', stance_on_change: change.poles[0].id })
	];
	const { charts, unplotted } = stanceCharts(day(rows), 5);
	expect(charts.map((chart) => chart.title)).toEqual([borders.question]);
	expect(unplotted).toContainEqual({ question: change.question, positions: 1 });
	expect(unplotted).toHaveLength(activeAxes.length - 1);
});

test('section bars split filed stories, group all but the most used and count unfiled ones beside them', () => {
	const rows = [
		...articles(4, { section_ids: '["india"]' }, 'i'), ...articles(2, { section_ids: '["ai"]' }, 'a'),
		...articles(1, { section_ids: '["climate"]' }, 'c'), ...articles(3, { section_ids: '[]' }, 'u'),
		...articles(2, { section_ids: null, date: '2026-12-21', run_id: '2026-12-21-1' }, 'o')
	];
	const [sections] = sectionCharts(day(rows, ['2026-12-21', DAY]), 2, 5);
	expect(sections.parts.map((part) => [part.label, part.counts])).toEqual([
		['India', [0, 4]], ['AI', [0, 2]], ['Other sections', [0, 1]]
	]);
	expect(sections.aside).toEqual([{ label: 'Unclassified', counts: [0, 3] }]);
	expect(sections.headline.values).toEqual([null, 70]);
	expect(mixKey(sections, 0, 5, String).note).toBe('Not recorded');
});

test('each top tag keeps its own bars on one scale, and a story with two tags counts under both', () => {
	const rows = [
		...articles(3, { tags: '["chips"]' }, 'c'), row({ item_id: 'x', tags: '["chips","trade"]' }),
		...articles(2, { tags: '["trade"]', date: '2026-12-21', run_id: '2026-12-21-1' }, 't'),
		...articles(4, { tags: '[]' }, 'n'), row({ item_id: 'o', tags: null })
	];
	const slots = day(rows, ['2026-12-21', DAY]);
	const charts = tagCharts(slots, 6);
	expect(charts.map((chart) => [chart.title, chart.drawn])).toEqual([['Chips', [0, 4]], ['Trade and tariffs', [2, 1]]]);
	expect(charts.map((chart) => chart.measure === 'count' && chart.ceiling)).toEqual([4, 4]);
	expect(charts[0].aside).toEqual([{ label: 'No tag', counts: [0, 4] }]);
	expect(charts[0].totals).toEqual([2, 8]);
	expect(tagCharts(slots, 1).map((chart) => chart.title)).toEqual(['Chips']);
	expect(tagCharts(day([row({ tags: '[]' })]), 6)).toEqual([]);
});

test('a count on a UTC day still running is not compared with a whole day', () => {
	const headline = { label: 'Feeds failing', unit: 'count', values: [] } as const;
	expect(countStillGrowing(headline, 'day', DAY, DAY)).toBe(true);
	expect(countStillGrowing(headline, 'day', '2026-12-21', DAY)).toBe(false);
	expect(countStillGrowing(headline, 'run', DAY, DAY)).toBe(false);
	expect(countStillGrowing({ ...headline, unit: 'share' }, 'day', DAY, DAY)).toBe(false);
});

test('every kind the model may answer with has a fill in the frame styles', () => {
	const styles = readFileSync(new URL('../src/styles/frame.generated.css', import.meta.url), 'utf8');
	for (const { fill } of kindChart(day([]), 5).parts) {
		expect(styles).toContain(`${fill.slice(4, -1)}:`);
	}
});

test('the classification read asks for every active stance axis', () => {
	for (const axis of activeAxes) expect(classificationQuery.columns).toContain(axis.id.replaceAll('-', '_'));
});
