/** How much of each recorded slot did summary prompts use on each UTC day? */
import type { Row } from '../../data/ledger';
import { utcInstant } from '../pipelines/article-clocks';
import { finiteCell } from '../rates';

const UPPER_PROMPT_PERCENTILE = 0.9;

export interface SlotReading {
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
	peak: PromptPeak | null;
}

interface PromptPeak { used: number; capacity: number; share: number }

interface SlotSamples {
	values: number[];
	first: number | null;
}

function positive(value: Row[string] | undefined): number | null {
	const number = finiteCell(value);
	return number !== null && number > 0 ? number : null;
}

export function recordedPromptCapacity(row: Row): number | null {
	const context = positive(row.n_ctx_configured), parallel = positive(row.n_parallel);
	const capacity = context === null || parallel === null ? null : context / parallel;
	return capacity !== null && Number.isFinite(capacity) && capacity > 0 ? capacity : null;
}

export function summaryContext(rows: readonly Row[], calendar: readonly string[]) {
	const buckets = new Map(calendar.map((date) => [date, {
		recorded: 0, measured: 0, peak: null as PromptPeak | null, slots: new Map<number, SlotSamples>()
	}]));
	const prompts: number[] = [];
	let cut = 0, measured = 0;
	for (const row of rows) {
		if (typeof row.date !== 'string') continue;
		const day = buckets.get(row.date);
		if (day === undefined) continue;
		if (positive(row.truncation_cap_tokens) !== null) cut++;
		const used = positive(row.summary_input_tokens);
		if (used === null) continue;
		prompts.push(used);
		day.recorded++;
		const capacity = recordedPromptCapacity(row);
		if (capacity === null) continue;
		const share = used / capacity;
		if (day.peak === null || share > day.peak.share || (share === day.peak.share && used > day.peak.used)) {
			day.peak = { used, capacity, share };
		}
		const group = day.slots.get(capacity) ?? { values: [], first: null };
		group.values.push(used);
		const started = utcInstant(row.item_started_at);
		if (started !== null && (group.first === null || started < group.first)) group.first = started;
		day.slots.set(capacity, group);
		day.measured++;
		measured++;
	}
	const days: ContextDay[] = [...buckets].map(([date, day]) => {
		const groups = [...day.slots];
		// Use the first recorded article only to order the cohorts, not to date a switch.
		const timed = groups.every(([, samples]) => samples.first !== null);
		groups.sort(([a, left], [b, right]) => (timed ? (left.first ?? 0) - (right.first ?? 0) : 0) || a - b);
		const slots = groups.map(([capacity, { values }]) => {
			const used = values.sort((a, b) => a - b)[Math.ceil(UPPER_PROMPT_PERCENTILE * values.length) - 1];
			return { capacity, used, room: capacity - used, measured: values.length };
		});
		return { date, recorded: day.recorded, measured: day.measured, slots, peak: day.peak };
	});
	return { days, prompts, cut, measured };
}
