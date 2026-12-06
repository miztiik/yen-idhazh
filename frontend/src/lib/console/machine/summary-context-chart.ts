/** How does the prompt chart connect each reported slot without inventing a reading? */
import { dateSeries, type DateSeriesOptions, type SeriesInput } from '../../charts/d3/dateSeries';
import type { ChartToken } from '../../charts/theme';
import type { ContextRoomStops } from '../console-style';
import type { ContextDay, SlotReading } from './summary-context';

type ContextLine = Pick<SeriesInput, 'label' | 'token' | 'lineStyle'> & {
	key: Exclude<keyof SlotReading, 'measured'>;
};

export const CONTEXT_LINES: readonly ContextLine[] = [
	{ key: 'used', label: 'Prompt used (p90)', token: '--chart-context-used' },
	{ key: 'room', label: 'Room before reply', token: '--chart-context-room-wide' },
	{ key: 'capacity', label: 'Slot capacity', token: '--chart-context-limit', lineStyle: 'step-guide' }
];

type RoomStop = { share: number; token: ChartToken };

export function contextRoomScale([warm, cool, wide]: ContextRoomStops): RoomStop[] {
	return [
		{ share: 0, token: '--chart-context-room-hot' },
		{ share: warm, token: '--chart-context-room' },
		{ share: cool, token: '--chart-context-room-cool' },
		{ share: wide, token: '--chart-context-room-wide' }
	];
}

export function contextRoomShare(slot: SlotReading): number {
	return Math.max(0, slot.room) / slot.capacity;
}

export function contextRoomPaint(share: number, scale: readonly RoomStop[]): string {
	const high = scale.findIndex((stop) => stop.share >= share);
	if (high <= 0) return `var(${scale[high === -1 ? scale.length - 1 : high].token})`;
	const [a, b] = [scale[high - 1], scale[high]];
	if (share === b.share) return `var(${b.token})`;
	const percent = 100 * (b.share - share) / (b.share - a.share);
	return `color-mix(in srgb, var(${a.token}) ${percent}%, var(${b.token}))`;
}

export function contextRoomLegend(scale: readonly RoomStop[]): string {
	const full = scale[scale.length - 1].share;
	return `linear-gradient(to left, ${scale.map(({ share, token }) => `var(${token}) ${100 * share / full}%`).join(', ')})`;
}

export function summaryContextChart(days: readonly ContextDay[], scale: readonly RoomStop[], options: DateSeriesOptions) {
	const series: SeriesInput[] = CONTEXT_LINES.map(({ key, ...line }) => ({
		...line,
		marker: 'none',
		points: days.map(({ date, slots }) => {
			const reading = (slot: SlotReading) => ({
				value: key === 'room' ? Math.max(0, slot.room) : slot[key],
				paint: key === 'room' ? contextRoomPaint(contextRoomShare(slot), scale) : undefined
			});
			if (slots.length < 2) return { date, ...(slots[0] === undefined ? { value: null } : reading(slots[0])) };
			return { date, value: null, samples: slots.map((slot, index) => ({
				...reading(slot), offset: index / (slots.length - 1) - 0.5
			})) };
		})
	}));
	const geometry = dateSeries(series, options);
	if (geometry === null) return null;
	const shares = days.flatMap(({ slots }) => slots.map(contextRoomShare));
	for (const line of geometry.lines) {
		if (line.label !== CONTEXT_LINES[1].label) continue;
		line.strokeStops = line.points.flatMap(({ x, paint }, index, points) => {
			const previous = points[index - 1];
			const from = shares[index - 1];
			const to = shares[index];
			const between = previous === undefined ? [] : scale.flatMap(({ share, token }) => {
				if (share <= Math.min(from, to) || share >= Math.max(from, to)) return [];
				return [{ x: previous.x + (x - previous.x) * (share - from) / (to - from), paint: `var(${token})` }];
			}).sort((a, b) => a.x - b.x);
			return [...between, { x, paint: paint ?? `var(${line.token})` }];
		});
	}
	return geometry;
}
