/** How much of each recorded slot did summary prompts use on each UTC day? */
import type { Row } from '../../data/ledger';
import { finiteCell } from '../rates';

const UPPER_PROMPT_PERCENTILE = 0.9;
export const CONTEXT_CAPACITY_TOKEN = '--chart-marker';
export const CONTEXT_PROMPT_TOKEN = '--chart-measure';

interface SlotReading {
	capacity: number;
	used: number;
	room: number;
	measured: number;
}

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

/** Keep capacities separate while holding the same date slots in every plot. */
export function summaryContextBands(days: readonly ContextDay[]) {
	const sizes = [...new Set(days.flatMap(({ slots }) => slots.map(({ capacity }) => capacity)))].sort((a, b) => a - b);
	return sizes.map((capacity) => ({
		capacity,
		days: days.map(({ date, slots, recorded, measured }) => {
			const slot = slots.find((reading) => reading.capacity === capacity) ?? null;
			return {
				date, slot, recorded, measured,
				used: slot === null ? null : Math.min(slot.used, capacity),
				left: slot === null ? null : Math.max(0, slot.room),
				excess: slot === null ? null : Math.max(0, -slot.room)
			};
		})
	}));
}
