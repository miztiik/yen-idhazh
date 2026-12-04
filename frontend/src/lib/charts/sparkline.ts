/** Direction at a glance, inside a card.
 *
 * The question: which way is this going. Not "by how much" - the number beside
 * it says that. So the sparkline carries no axis, no gridline and no label: it
 * is a shape, and anything else on it is competing with the number it exists to
 * support.
 *
 * The domain is the drawn extent rather than zero. A sparkline is about change,
 * and anchoring at zero flattens every series whose variation is small next to
 * its level - which is most of them.
 *
 * The strip keeps the same dates as the plot, including unmeasured slots
 * between readings.
 */

import { shortDate } from '../format';
import { readoutOf, type Readout } from './readout';

/** The rules one line is drawn by, with no drawing attached.
 *
 * A trend inside a list row cannot be a chart instance - a failure ledger has
 * one per row. So the domain rule, the movement rule and the two-point minimum
 * live here, where the card, the row and every test read them from one place. */
export interface SparklineShape {
	/** The finite values, in order. */
	values: number[];
	min: number;
	max: number;
	/** Last minus first, as a share of first. Null where the first is zero or
	 * there is nothing to compare. The card prints this; the line only shows it. */
	movement: number | null;
	rising: boolean;
	empty: boolean;
}

/** One reading of a line: the day it was taken, in the ledger's spelling, and
 * its value, or null where the ledger has none. */
export interface SparkPoint {
	date: string;
	value: number | null;
}

/** The shape plus the points to draw. Kept apart so the console does not carry
 * the normalising arithmetic for a line it does not draw as markup. */
export interface SparklineMarks extends SparklineShape {
	/** The points in the unit square, y measured downward the way SVG does. A
	 * flat series sits on the middle line rather than on an edge. */
	points: { x: number; y: number; column: number }[];
	/** Dates from the first to the last reading, including supplied gaps. */
	dates: string[];
	measuredDates: string[];
}

/** What a line measures, as its strip names and prints it. */
export interface SparklineSeries {
	/** The strip entry's label. */
	label: string;
	/** The one formatter the figure beside the line and the strip both print
	 * through, told the day a value was taken on. */
	format: (value: number, date: string) => string;
}

/** A sentence that belongs to one drawn day - the model changed on it. */
export interface SparklineRule {
	/** Which drawn point it lands on, counted from the oldest. */
	point: number;
	label: string;
}

/** The colour a line is drawn in, and so the swatch its strip prints as its key. */
export const SPARKLINE_SWATCH = 'var(--chart-measure)';

const NOT_MEASURED = 'Nothing was recorded on this day.';

export function sparklineShape(values: readonly number[]): SparklineShape {
	const points = values.filter((v) => Number.isFinite(v));
	// Two points is the minimum that has a direction. One is a dot, and a dot
	// with a trend arrow beside it is a lie.
	if (points.length < 2) {
		return { values: points, min: 0, max: 0, movement: null, rising: false, empty: true };
	}

	const first = points[0];
	const last = points[points.length - 1];

	return {
		values: points,
		min: Math.min(...points),
		max: Math.max(...points),
		movement: first === 0 ? null : (last - first) / first,
		rising: last >= first,
		empty: false
	};
}

/** The line a component draws, from its readings oldest first. */
export function sparklineMarks(readings: readonly SparkPoint[]): SparklineMarks {
	const kept = readings.flatMap(({ date, value }, index) =>
		value !== null && Number.isFinite(value) ? [{ date, value, index }] : []);
	const shape = sparklineShape(kept.map((reading) => reading.value));
	const measuredDates = kept.map(({ date }) => date);
	if (shape.empty) return { ...shape, points: [], dates: measuredDates, measuredDates };

	const first = kept[0].index;
	const last = kept[kept.length - 1].index;
	const span = shape.max - shape.min;
	return {
		...shape,
		points: kept.map(({ value, index }) => ({
			x: (index - first) / (last - first),
			y: span === 0 ? 0.5 : 1 - (value - shape.min) / span,
			column: index - first
		})),
		dates: readings.slice(first, last + 1).map(({ date }) => date),
		measuredDates
	};
}

/** The strip a line reads into: one column per drawn day, its one series, and
 * each rule's sentence on the day it lands on.
 *
 * One function for every line, whether the line prints its own strip or the
 * list it sits in prints one for all of its rows, so the two cannot show one
 * row two different ways. A line too short to draw has no column, and the
 * strip prints nothing for it. */
export function sparklineReadout(
	marks: SparklineMarks,
	series: SparklineSeries,
	rules: readonly SparklineRule[]
): Readout {
	const dates = marks.empty ? [] : marks.dates;
	const values = dates.map<number | null>(() => null);
	marks.points.forEach(({ column }, index) => { values[column] = marks.values[index]; });
	return readoutOf({
		type: 'dateSeries',
		columns: dates.map(shortDate),
		series: [
			{
				label: series.label,
				swatch: SPARKLINE_SWATCH,
				values,
				format: (value, column) => series.format(value, dates[column])
			}
		],
		events: {
			lines: dates.map((_, column) =>
				rules
					.filter((rule) => rule.point === column)
					.map((rule) => ({ label: rule.label, value: '', swatch: null }))
			)
		},
		notMeasured: NOT_MEASURED,
		resting: 'newest'
	});
}
