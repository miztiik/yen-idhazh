import { shortDate } from '../format';
import {
	sparklineMarks,
	type SparkPoint,
	type SparklineMarks,
	type SparklineRule
} from '../charts/sparkline';

/** A model change, as a card's line and the table's divider both read it. */
export interface CardSwap {
	date: string;
	model: string;
}

/** One card's drawn points and the swap rules that land on them. */
export interface CardTrend {
	marks: SparklineMarks;
	rules: SparklineRule[];
}

/** Every card's line and its swap rules, built in one pass over the open window.
 *
 * The cards, the table under them and the reason panel all read one selected
 * view. A card that re-walked the window on its own is how a marker on a card
 * and the divider in the table below it come to name a different day for the
 * same swap. So the window is walked once here and every column is filled
 * together, rather than once per card.
 *
 * Each card keeps the slots between its first and last reading. Missing
 * readings inside that span break the line. A swap uses the first measured
 * date at or after the change, except at the left edge, where the line has
 * no earlier reading to compare.
 */
export function buildCardTrends<Day extends { date: string }>(
	keys: readonly string[],
	window: readonly Day[],
	read: (day: Day, key: string) => number | null,
	swaps: readonly CardSwap[]
): Map<string, CardTrend> {
	const readings: Record<string, SparkPoint[]> = {};
	for (const key of keys) readings[key] = [];
	for (const day of window) {
		for (const key of keys) readings[key].push({ date: day.date, value: read(day, key) });
	}
	const trends = new Map<string, CardTrend>();
	for (const key of keys) {
		const marks = sparklineMarks(readings[key]);
		if (marks.empty) {
			trends.set(key, { marks, rules: [] });
			continue;
		}
		const rules = swaps.flatMap((swap) => {
			const index = marks.measuredDates.findIndex((date) => date >= swap.date);
			if (index < 1) return [];
			return [
				{ point: marks.points[index].column, label: `The model changed to ${swap.model} on ${shortDate(swap.date)}.` }
			];
		});
		trends.set(key, { marks, rules });
	}
	return trends;
}
