/** Group already bounded readings by UTC day or by the actual recorded run. */
import { isDay } from '../../data/slice-shapes';
import { dayMonth } from '../../format';

export type HardwareGrain = 'day' | 'run';
export const HARDWARE_GRAINS = [{ value: 'run', label: 'By run' }, { value: 'day', label: 'By day' }] as const;

export interface HardwareSlot {
	readonly key: string;
	readonly date: string;
	readonly runId: string | null;
}

export interface SlotRows<T> extends HardwareSlot {
	readonly rows: readonly T[];
}

export function slotKey(date: string, runId: string): string {
	return JSON.stringify([date, runId]);
}

/** Name a slot as a reader would: its day, and for a run which of that day's runs it is. */
export function slotLabel(slots: readonly HardwareSlot[], index: number): string {
	const slot = slots[index];
	if (slot === undefined) return '';
	if (slot.runId === null) return dayMonth(slot.date);
	return `${dayMonth(slot.date)} run ${runOrder(slots, index)}`;
}

/** A slot's name under a headline figure: the UTC day first, then the run inside it. */
/** The names a headline gives one slot; a run also has a short one for its own day. */
export function headlineNames(slots: readonly HardwareSlot[], index: number): { label: string; sameDayLabel?: string } {
	const slot = slots[index];
	if (slot === undefined) return { label: '' };
	const day = `${dayMonth(slot.date)} UTC`;
	if (slot.runId === null) return { label: day };
	const run = `run ${runOrder(slots, index)}`;
	return { label: `${day} \u00b7 ${run}`, sameDayLabel: run };
}

function runOrder(slots: readonly HardwareSlot[], index: number): number {
	return slots.slice(0, index + 1).filter(({ date }) => date === slots[index].date).length;
}

export function hardwareSlots<T>(
	rows: readonly T[], calendar: readonly string[], grain: HardwareGrain,
	identity: (row: T) => { date?: unknown; runId?: unknown }
): SlotRows<T>[] {
	const span = new Set(calendar);
	const slots = new Map<string, HardwareSlot & { rows: T[] }>();
	if (grain === 'day') {
		for (const date of calendar) slots.set(date, { key: date, date, runId: null, rows: [] });
	}
	for (const row of rows) {
		const { date, runId } = identity(row);
		if (!isDay(date) || !span.has(date)) continue;
		const run = typeof runId === 'string' && runId.trim() !== '' ? runId : null;
		if (grain === 'run' && run === null) continue;
		const key = grain === 'day' || run === null ? date : slotKey(date, run);
		let slot = slots.get(key);
		if (slot === undefined) {
			slot = { key, date, runId: run, rows: [] };
			slots.set(key, slot);
		}
		slot.rows.push(row);
	}
	return [...slots.values()].sort((a, b) => a.date.localeCompare(b.date) ||
		(a.runId ?? '').localeCompare(b.runId ?? '', 'en', { numeric: true }));
}
