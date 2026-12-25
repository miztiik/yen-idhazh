/** Rank recorded feed days without treating skipped or refused reads as answers. */
import { rankedList, type RankedGeometry } from '$lib/charts/d3/rankedList';
import { windowFromDates, daysBetween, type TimeWindow } from '$lib/charts/viewport';
import { answered, failing, feedDays } from '$lib/feed-health';
import type { FeedInput } from './feeds-failed';

/** One ranked feed, small enough to ship: the page rebuilds the bar from it. */
export interface FeedRankRow {
	label: string;
	value: number;
	context: string;
}

export interface FeedRankWindow {
	span: TimeWindow | null;
	floor: number;
	working: readonly FeedRankRow[];
	failing: readonly FeedRankRow[];
}

/** One answer per window length, keyed by the number of days. */
export type FeedRankWindows = Readonly<Record<number, FeedRankWindow>>;

export function feedRankWindow(input: FeedInput, windowDays: number, limit: number): FeedRankWindow {
	const known = input.results.filter((row) => answered(row) || failing(row));
	const span = windowFromDates(known.map(({ date }) => date), windowDays);
	const feeds = new Map<string, typeof known>();
	for (const row of known) {
		if (!span || row.date < span.start) continue;
		const rows = feeds.get(row.feedId);
		if (rows) rows.push(row);
		else feeds.set(row.feedId, [row]);
	}
	const floor = span ? daysBetween(span.start, span.end) : 1;
	const rows = Array.from(feeds, ([label, readings]) => {
		const days = feedDays(readings);
		const failed = days.filter(({ outcome }) => outcome === 'failed').length;
		return { label, recorded: days.length, good: days.length - failed, failed };
	});
	const top = (kind: 'good' | 'failed'): FeedRankRow[] => (rankedList(rows
		.filter((row) => row[kind] > 0)
		.map((row) => ({ label: row.label, value: row[kind], context: `${row.recorded} observed UTC days` })),
	{ max: limit, scaleFloor: floor })?.rows ?? [])
		.map(({ label, value, row }) => ({ label, value, context: row.context ?? '' }));
	return { span, floor, working: top('good'), failing: top('failed') };
}

export function feedRanksByWindow(input: FeedInput, windows: readonly number[], limit: number): FeedRankWindows {
	return Object.fromEntries(windows.map((days) => [days, feedRankWindow(input, days, limit)]));
}

const dayCount = (value: number) => `${value} ${value === 1 ? 'day' : 'days'}`;

export function feedRankGeometry(rows: readonly FeedRankRow[], floor: number, limit: number): RankedGeometry | null {
	return rankedList(rows, { max: limit, scaleFloor: floor, formatValue: dayCount });
}
