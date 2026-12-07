/** How does the prompt chart connect each reported slot without inventing a reading? */
import { dateSeries, type DateSeriesOptions, type SeriesInput } from '../../charts/d3/dateSeries';
import { THERMAL_STOPS, thermalPaint } from '../../charts/thermal-ramp';
import type { ContextDay, SlotReading } from './summary-context';

type ContextLine = Pick<SeriesInput, 'label' | 'token' | 'lineStyle'> & {
	key: Exclude<keyof SlotReading, 'measured'>;
};

export const CONTEXT_LINES: readonly ContextLine[] = [
	{ key: 'used', label: 'Prompt used (p90)', token: '--chart-thermal-ice' },
	{ key: 'room', label: 'Room before reply', token: '--chart-run-planned' },
	{ key: 'capacity', label: 'Slot capacity', token: '--chart-context-limit', lineStyle: 'step-guide' }
];

export function contextRoomShare(slot: SlotReading): number {
	return Math.max(0, slot.room) / slot.capacity;
}

const promptShare = (slot: SlotReading) => Math.min(1, slot.used / slot.capacity);
export const promptPaint = (slot: SlotReading) => thermalPaint(promptShare(slot));

export function summaryContextChart(days: readonly ContextDay[], options: DateSeriesOptions) {
	const series: SeriesInput[] = CONTEXT_LINES.map(({ key, ...line }) => ({
		...line,
		marker: 'none',
		points: days.map(({ date, slots }) => {
			const reading = (slot: SlotReading) => ({
				value: key === 'room' ? Math.max(0, slot.room) : slot[key],
				paint: key === 'used' ? promptPaint(slot) : undefined
			});
			if (slots.length < 2) return { date, ...(slots[0] === undefined ? { value: null } : reading(slots[0])) };
			return { date, value: null, samples: slots.map((slot, index) => ({
				...reading(slot), offset: index / (slots.length - 1) - 0.5
			})) };
		})
	}));
	const geometry = dateSeries(series, options);
	if (geometry === null) return null;
	const shares = days.flatMap(({ slots }) => slots.map(promptShare));
	for (const line of geometry.lines) {
		if (line.label !== CONTEXT_LINES[0].label) continue;
		line.strokeStops = line.points.flatMap(({ x, paint }, index, points) => {
			const previous = points[index - 1];
			const from = shares[index - 1];
			const to = shares[index];
			const between = previous === undefined ? [] : THERMAL_STOPS.flatMap(({ share, paint }) => {
				if (share <= Math.min(from, to) || share >= Math.max(from, to)) return [];
				return [{ x: previous.x + (x - previous.x) * (share - from) / (to - from), paint }];
			}).sort((a, b) => a.x - b.x);
			return [...between, { x, paint: paint ?? `var(${line.token})` }];
		});
	}
	return geometry;
}
