/** Which actual memory sample belongs to each day, and which of its parts may be added? */
import type { Row } from '../../data/ledger';
import { finiteCell } from '../rates';
import { utcInstant } from '../pipelines/article-clocks';

export const BYTES_PER_GIB = 2 ** 30;
export const MEMORY_PARTS = ['model', 'other', 'worker', 'unsplit', 'held'] as const;
export type MemoryPart = (typeof MEMORY_PARTS)[number];

interface MemoryReading {
	date: string;
	item: string | null;
	capacity: number;
	available: number;
}

interface EndMemory extends MemoryReading {
	kind: 'end';
	at: number;
	anonymous: { model: number | null; worker: number | null };
	resident: { model: number | null; worker: number | null };
	swap: { used: number; capacity: number } | null;
}

interface MinimumMemory extends MemoryReading {
	kind: 'minimum';
	source: string | null;
}

export interface MemoryDay {
	date: string;
	reading: EndMemory | MinimumMemory | null;
}

function magnitude(value: Row[string] | undefined): number | null {
	const number = finiteCell(value);
	return number !== null && number >= 0 ? number : null;
}

function text(value: Row[string] | undefined): string | null {
	return typeof value === 'string' && value.trim() ? value : null;
}

function sample(row: Row, kind: 'end' | 'minimum'): MemoryDay['reading'] {
	const capacity = magnitude(row.os_mem_total_bytes);
	const available = magnitude(kind === 'end' ? row.os_mem_available_bytes : row.os_mem_available_min_bytes);
	if (capacity === null || capacity <= 0 || available === null || available > capacity) return null;
	const common = { capacity, available, item: text(row.item_id) };
	if (kind === 'minimum') {
		return typeof row.date === 'string' ? { ...common, kind, date: row.date, source: text(row.source_id) } : null;
	}
	const at = utcInstant(row.item_ended_at);
	if (at === null) return null;
	const totalSwap = magnitude(row.os_swap_total_bytes);
	const freeSwap = magnitude(row.os_swap_free_bytes);
	return {
		...common, kind, at, date: new Date(at).toISOString().slice(0, 10),
		anonymous: { model: magnitude(row.llama_rss_anon_bytes), worker: magnitude(row.python_rss_anon_bytes) },
		resident: { model: magnitude(row.llama_rss_bytes), worker: magnitude(row.python_rss_bytes) },
		swap: totalSwap !== null && freeSwap !== null && freeSwap <= totalSwap
			? { used: totalSwap - freeSwap, capacity: totalSwap } : null
	};
}

function byItem(left: MemoryReading, right: MemoryReading): number {
	return (left.item ?? '').localeCompare(right.item ?? '');
}

function compare(left: NonNullable<MemoryDay['reading']>, right: NonNullable<MemoryDay['reading']>): number {
	if (left.kind === 'end' && right.kind === 'end') {
		return (right.capacity - right.available) - (left.capacity - left.available) || left.at - right.at || byItem(left, right);
	}
	if (left.kind === 'minimum' && right.kind === 'minimum') {
		return left.available - right.available || right.capacity - left.capacity || byItem(left, right) ||
			(left.source ?? '').localeCompare(right.source ?? '');
	}
	throw new Error('Memory samples from different instruments cannot be compared.');
}

export function memoryTimeline(rows: readonly Row[], dates: readonly string[], kind: 'end' | 'minimum'): MemoryDay[] {
	const days = new Map<string, MemoryDay['reading']>(dates.map((date) => [date, null]));
	for (const row of rows) {
		const reading = sample(row, kind);
		if (reading === null || !days.has(reading.date)) continue;
		const previous = days.get(reading.date) ?? null;
		if (previous === null || compare(reading, previous) < 0) days.set(reading.date, reading);
	}
	return [...days].map(([date, reading]) => ({ date, reading }));
}

export function memoryParts(reading: NonNullable<MemoryDay['reading']>): {
	parts: readonly { key: MemoryPart; bytes: number }[]; disagreement: number | null
} {
	const held = reading.capacity - reading.available;
	if (reading.kind === 'minimum') return { parts: [{ key: 'held', bytes: held }], disagreement: null };
	const { model, worker } = reading.anonymous;
	if (model !== null && worker !== null) {
		const other = held - model - worker;
		if (other >= 0) return { parts: [{ key: 'model', bytes: model }, { key: 'other', bytes: other },
			{ key: 'worker', bytes: worker }], disagreement: null };
		return { parts: [{ key: 'unsplit', bytes: held }], disagreement: -other };
	}
	return { parts: [{ key: 'unsplit', bytes: held }], disagreement: null };
}

/** Clip only the drawing, not the sample or its reading. */
export function memoryMarkParts(parts: ReturnType<typeof memoryParts>['parts'], ceiling: number) {
	let remaining = ceiling;
	const visible = parts.flatMap(({ key, bytes }) => {
		const drawn = Math.min(remaining, bytes);
		remaining -= drawn;
		return drawn > 0 ? [{ key, bytes: drawn }] : [];
	});
	return visible.length > 0 ? visible : [{ key: parts[0].key, bytes: 0 }];
}
