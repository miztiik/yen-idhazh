/** How much of each recorded slot did summary prompts use on each UTC day? */
import type { SeriesInput } from '../../charts/d3/dateSeries';
import type { Row } from '../../data/ledger';
import { finiteCell } from '../rates';

const UPPER_PROMPT_PERCENTILE = 0.9;

interface SlotReading {
	capacity: number;
	used: number;
	room: number;
	measured: number;
}

type ContextLine = Pick<SeriesInput, 'label' | 'token' | 'marker' | 'lineStyle'> & {
	key: Exclude<keyof SlotReading, 'measured'>;
};
export const CONTEXT_LINES: readonly ContextLine[] = [
	{ key: 'used', label: 'Prompt used (p90)', token: '--chart-context-used', marker: 'filled' },
	{ key: 'room', label: 'Room before reply', token: '--chart-context-room', marker: 'open' },
	{ key: 'capacity', label: 'Slot capacity', token: '--chart-context-limit', lineStyle: 'step-guide' }
];

export interface ContextDay {
	date: string;
	recorded: number;
	measured: number;
	slots: SlotReading[];
}

function positive(value: Row[string] | undefined): number | null {
	const number = finiteCell(value);
	return number !== null && number > 0 ? number : null;
}

export function summaryContext(rows: readonly Row[], calendar: readonly string[]) {
	const buckets = new Map(calendar.map((date) => [date, { recorded: 0, measured: 0, slots: new Map<number, number[]>() }]));
	const prompts: number[] = [];
	let cut = 0, measured = 0;
	let peak: { date: string; used: number; capacity: number; share: number } | null = null;
	for (const row of rows) {
		if (typeof row.date !== 'string') continue;
		const day = buckets.get(row.date);
		if (day === undefined) continue;
		if (positive(row.truncation_cap_tokens) !== null) cut++;
		const used = positive(row.summary_input_tokens);
		if (used === null) continue;
		prompts.push(used);
		day.recorded++;
		const context = positive(row.n_ctx_configured), parallel = positive(row.n_parallel);
		if (context === null || parallel === null) continue;
		const capacity = context / parallel;
		if (!Number.isFinite(capacity) || capacity <= 0) continue;
		const share = used / capacity;
		if (peak === null || share > peak.share || (share === peak.share && used > peak.used)) {
			peak = { date: row.date, used, capacity, share };
		}
		const group = day.slots.get(capacity) ?? [];
		group.push(used);
		day.slots.set(capacity, group);
		day.measured++;
		measured++;
	}
	const days: ContextDay[] = [...buckets].map(([date, day]) => ({
		date, recorded: day.recorded, measured: day.measured,
		slots: [...day.slots].sort(([a], [b]) => a - b).map(([capacity, values]) => {
			const used = values.sort((a, b) => a - b)[Math.ceil(UPPER_PROMPT_PERCENTILE * values.length) - 1];
			return { capacity, used, room: capacity - used, measured: values.length };
		})
	}));
	return { days, prompts, cut, peak, measured };
}

/** A mixed day has separate points, not a weighted limit or an invented cutover. */
export function summaryContextSeries(days: readonly ContextDay[]): SeriesInput[] {
	type SlotPoint = { date: string; slot: SlotReading | null; columnOffset?: number };
	const mixed = new Map<number, SlotPoint[]>();
	for (const { date, slots } of days) {
		if (slots.length < 2) continue;
		for (const [index, slot] of slots.entries()) {
			const points = mixed.get(slot.capacity) ?? [];
			points.push({ date, slot, columnOffset: (index + 0.5) / slots.length - 0.5 });
			mixed.set(slot.capacity, points);
		}
	}
	const single = days.map(({ date, slots }) => ({ date, slot: slots.length === 1 ? slots[0] : null }));
	return CONTEXT_LINES.flatMap(({ key, ...line }): SeriesInput[] => {
		const points = (readings: readonly SlotPoint[]) =>
			readings.map(({ slot, ...point }) => ({
				...point, value: slot === null ? null : key === 'room' ? Math.max(0, slot.room) : slot[key]
			}));
		return [
			{ ...line, points: points(single) },
			...[...mixed].map(([capacity, readings]): SeriesInput => ({
				...line, label: `${line.label} (${capacity})`, lineStyle: 'points', points: points(readings)
			}))
		];
	});
}
