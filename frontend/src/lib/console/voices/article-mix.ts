/** Which published articles does each run or UTC day hold, and how many take each value of a column? */
import type { Row } from '../../data/slice-shapes';
import { hardwareSlots, type HardwareGrain, type SlotRows } from '../machine/hardware-slots';
import { compareRuns } from '../queries/shared';
import { total } from './slot-mix';

export interface MixChoice { readonly id: string; readonly label: string }

/** One row per article in each slot, so a UTC day counts a re-run article once, as its newest run filed it. */
export function articleSlots(rows: readonly Row[], calendar: readonly string[], grain: HardwareGrain): SlotRows<Row>[] {
	return hardwareSlots(rows, calendar, grain, (row) => ({ date: row.date, runId: row.run_id }))
		.map((slot) => {
			const newest = new Map<Row[string], Row>();
			for (const row of slot.rows) {
				const held = newest.get(row.item_id);
				if (held === undefined || compareRuns(row.run_id, held.run_id) > 0) newest.set(row.item_id, row);
			}
			return { ...slot, rows: [...newest.values()] };
		});
}

/** Count each slot's articles by one column: the drawn parts, those counted beside them, then the rest. */
export function tally(slots: readonly SlotRows<Row>[], column: string,
	drawn: readonly (MixChoice & { readonly fill: string })[], aside: readonly MixChoice[], rest: string) {
	const counts = new Map([...drawn, ...aside].map(({ id }) => [id, slots.map(() => 0)]));
	const others = slots.map(() => 0);
	slots.forEach((slot, index) => {
		for (const row of slot.rows) {
			const value = row[column];
			(typeof value === 'string' ? counts.get(value) ?? others : others)[index] += 1;
		}
	});
	const parts = drawn.map(({ id, label, fill }) => ({ label, fill, counts: counts.get(id)! }));
	return {
		parts,
		aside: [...aside.map(({ id, label }) => ({ label, counts: counts.get(id)! })), { label: rest, counts: others }],
		drawn: slots.map((_, index) => total(parts.map((part) => part.counts[index]))),
		totals: slots.map((slot) => slot.rows.length)
	};
}
