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

/** A list column arrives as JSON text; null marks a row written before the column existed. */
const labelsOf = (value: Row[string]): string[] | null => typeof value === 'string' ? JSON.parse(value) as string[] : null;

/** Count each slot's labels from a list column; an article with two labels counts under both. */
export function labelTally(slots: readonly SlotRows<Row>[], column: string) {
	const recorded = slots.map((slot) => slot.rows.flatMap((row) => {
		const labels = labelsOf(row[column]);
		return labels === null ? [] : [labels];
	}));
	const window = new Map<string, number>();
	for (const label of recorded.flat(2)) window.set(label, (window.get(label) ?? 0) + 1);
	return {
		/** Most used first over the window. */
		ranked: [...window].sort(([a, x], [b, y]) => y - x || a.localeCompare(b)).map(([label]) => label),
		marks: (labels: readonly string[]) => recorded.map((articles) => articles.flat().filter((label) => labels.includes(label)).length),
		unlabelled: recorded.map((articles) => articles.filter((labels) => labels.length === 0).length),
		/** Articles whose labels were recorded. */
		totals: recorded.map((articles) => articles.length)
	};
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
