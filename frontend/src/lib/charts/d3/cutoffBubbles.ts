/** Place one day's article records without moving any coincident points. */
import { dayMonth } from '../../format';
import type { NumberFormatConfig } from '../../number-format';
import { labelWidth, thinLabels, tickAnchor, type Frame } from '../frame';
import { valueAxis } from './axis';
import { timeScale } from './scale';

export interface CutoffBubbleInput {
	endMs: number;
	workMinutes: number;
	words: number;
	status: 'cutoff' | 'reported' | 'unknown';
	callout: string;
}

interface Mark extends CutoffBubbleInput {
	index: number;
	x: number;
	y: number;
	radius: number;
}

interface Rect {
	left: number;
	right: number;
	top: number;
	bottom: number;
}

function touch(a: Rect, b: Rect, gap: number): boolean {
	return a.left < b.right + gap && a.right > b.left - gap &&
		a.top < b.bottom + gap && a.bottom > b.top - gap;
}

function labelOf(mark: Mark, blocked: readonly Rect[], box: Frame, gap: number) {
	const width = labelWidth(mark.callout, box.labels);
	const height = box.labels.leading;
	const reach = mark.radius + 3 * gap;
	const { x, y } = mark;
	const places = [
		[x + reach, y - height / 2], [x - reach - width, y - height / 2],
		[x - width / 2, y - reach - height], [x - width / 2, y + reach],
		[x + reach, y - reach - height], [x - reach - width, y - reach - height],
		[x + reach, y + reach], [x - reach - width, y + reach]
	];
	for (const [left, top] of places) {
		const rect = { left, top, right: left + width, bottom: top + height };
		if (left < box.left || top < box.top || rect.right > box.right || rect.bottom > box.bottom ||
			blocked.some((other) => touch(rect, other, gap))) continue;
		const toX = Math.max(rect.left, Math.min(x, rect.right));
		const toY = Math.max(rect.top, Math.min(y, rect.bottom));
		const fraction = (mark.radius + gap) / Math.hypot(toX - x, toY - y);
		return {
			index: mark.index, text: mark.callout, rect,
			fromX: x + (toX - x) * fraction, fromY: y + (toY - y) * fraction, toX, toY
		};
	}
	return null;
}

export function cutoffBubbles(
	rows: readonly CutoffBubbleInput[],
	{ box, density, numberFormat, datedAxis, calloutLimit }: {
		box: Frame; density: number; numberFormat: NumberFormatConfig; datedAxis: boolean; calloutLimit: number;
	}
) {
	if (rows.length === 0 || box.innerWidth <= 0 || box.innerHeight <= 0) return null;
	const span = Math.min(box.innerWidth, box.innerHeight);
	const radiusMax = Math.min(box.labels.fontSize, span / 8);
	const gap = Math.min(box.labels.fontSize / 4, radiusMax);
	const pad = radiusMax + 2 * gap;
	const plot = {
		...box, left: box.left + pad, right: box.right - pad, top: box.top + pad, bottom: box.bottom - pad,
		innerWidth: box.innerWidth - 2 * pad, innerHeight: box.innerHeight - 2 * pad
	};
	const [from, to, largest] = rows.reduce(([low, high, max], row) =>
		[Math.min(low, row.endMs), Math.max(high, row.endMs), Math.max(max, row.words)],
		[Infinity, -Infinity, 0]);
	const radius = (words: number) => largest === 0 ? 0 : radiusMax * Math.sqrt(words / largest);
	const x = timeScale([from, to], plot);
	const y = valueAxis(rows.map(({ workMinutes }) => workMinutes), plot, { along: 'y', ticks: density, number_format: numberFormat });
	const marks: Mark[] = rows.map((row, index) => ({
		...row, index, x: x(row.endMs), y: y.scale(row.workMinutes), radius: radius(row.words)
	}));

	const utcTicks = x.ticks(density);
	const ends = from === to ? [new Date(from)] : [new Date(from), new Date(to)];
	const dates = utcTicks.length > 1 ? utcTicks : ends;
	const precision = dates.some((date) => date.getUTCMilliseconds() !== 0) ? 23 :
		dates.some((date) => date.getUTCSeconds() !== 0) ? 19 : 16;
	const ticks = dates.map((date, index) => {
		const stamp = date.toISOString();
		const day = datedAxis ? `${dayMonth(stamp.slice(0, 10))} ` : '';
		return { x: x(date), text: day + stamp.slice(11, precision), anchor: tickAnchor(index, dates.length) };
	});
	const xLabels = thinLabels(ticks, box.labels).filter(({ text }) => labelWidth(text, box.labels) <= box.innerWidth);

	// Draw the important marks in front, without changing their time-order indices.
	const order = { reported: 0, unknown: 1, cutoff: 2 };
	const paintOrder = [...marks].sort((a, b) => order[a.status] - order[b.status] || b.radius - a.radius);
	const cutoffs = marks.filter((mark) => mark.status === 'cutoff');
	const longest = cutoffs.reduce<Mark | null>((best, one) => best === null || one.workMinutes > best.workMinutes ? one : best, null);
	const shortest = cutoffs.reduce<Mark | null>((best, one) => best === null || one.workMinutes < best.workMinutes ? one : best, null);
	const bracket = shortest === null || longest === null ? null : { x: box.right + 2 * gap, shortest, longest };

	const blocked = marks.map(({ x, y, radius: r }) => {
		const extent = r + gap;
		return { left: x - extent, right: x + extent, top: y - extent, bottom: y + extent };
	});
	const candidates = [...new Set([longest, shortest, cutoffs[0], cutoffs.at(-1), ...cutoffs])]
		.filter((mark): mark is Mark => mark != null).slice(0, calloutLimit);
	const callouts: NonNullable<ReturnType<typeof labelOf>>[] = [];
	for (const mark of candidates) {
		const placed = labelOf(mark, blocked, box, gap);
		if (placed === null) continue;
		callouts.push(placed);
		blocked.push(placed.rect);
	}
	const quarter = Math.round(largest / 4);
	const sizes = quarter > 0 && quarter < largest ? [quarter, largest] : [largest];
	if (largest > 0 && rows.some(({ words }) => words === 0)) sizes.unshift(0);
	const legend = sizes.map((words) => ({ words, radius: radius(words) }));

	return {
		box, y, ticks, xLabels, marks, paintOrder, callouts, bracket, legend, gap,
		legendDiameter: 2 * (radiusMax + gap), baseline: y.scale(0),
		resting: longest?.index ?? marks.length - 1
	};
}
