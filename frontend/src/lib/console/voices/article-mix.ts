/** How did the published articles of each run or UTC day split into named parts? */
import type { SeriesInput } from '../../charts/d3/dateSeries';
import type { ReadoutLine } from '../../charts/readout';
import type { Row } from '../../data/slice-shapes';
import { hardwareSlots, type HardwareGrain, type SlotRows } from '../machine/hardware-slots';
import { compareRuns } from '../queries/shared';

export interface MixCount {
	readonly label: string;
	/** Articles in each slot. */
	readonly counts: readonly number[];
}

/** Bars split each slot's articles into shares, or count them. */
type Measure =
	| { readonly measure: 'share'; /** What an article in a bar is. */ readonly barOf: string }
	| { readonly measure: 'count' };

export type ArticleMix = Measure & {
	readonly id: string;
	/** The question the model was asked, where the panel title does not already say it. */
	readonly title: string | null;
	/** What each label means, as the model is told. */
	readonly about: readonly string[];
	readonly headline: { readonly label: string; readonly values: readonly (number | null)[] };
	readonly stackOrder: 'series' | 'descending';
	/** The parts the bars stack. */
	readonly parts: readonly (MixCount & { readonly fill: string })[];
	/** Parts the bars leave out; the key still counts them. */
	readonly aside: readonly MixCount[];
	/** Articles in each slot's bar. */
	readonly drawn: readonly number[];
	/** Every article in each slot. */
	readonly totals: readonly number[];
};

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

/** A share of too few articles misleads, so below the floor there is none. */
export function shareOf(count: number, of: number, floor: number): number | null {
	return of >= floor ? (count / of) * 100 : null;
}

export function percent(value: number): string {
	return value > 0 && value < 1 ? '<1%' : `${Math.round(value)}%`;
}

export const total = (counts: readonly number[]) => counts.reduce((sum, count) => sum + count, 0);

export function shareHeadline(label: string, counts: readonly number[], of: readonly number[], floor: number): ArticleMix['headline'] {
	return { label, values: counts.map((count, index) => shareOf(count, of[index], floor)) };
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

export function mixSeries(mix: ArticleMix, slots: readonly SlotRows<Row>[], floor: number,
	count: (value: number) => string): SeriesInput[] {
	return mix.parts.map((part) => ({
		// The fill paints the bars; the token is only the fallback the type asks for.
		label: part.label, token: '--chart-1', fill: part.fill, unit: mix.measure === 'share' ? '%' : undefined,
		points: slots.map((slot, index) => {
			const at = { date: slot.date, key: slot.key };
			const counted = part.counts[index];
			if (mix.measure === 'count') {
				return slot.rows.length === 0 ? { ...at, value: null } : { ...at, value: counted, shown: count(counted) };
			}
			const value = shareOf(counted, mix.drawn[index], floor);
			return value === null ? { ...at, value } : { ...at, value, shown: `${percent(value)} (${count(counted)})` };
		})
	}));
}

type KeyEntry = ReadoutLine & { readonly mark?: 'outline' };

/** The reading under a chart: every part of one slot, with what the bars leave out beside it. */
export function mixKey(mix: ArticleMix, index: number, floor: number, count: (value: number) => string):
	{ groups: KeyEntry[][]; note: string | undefined } {
	const all = mix.totals[index] ?? 0;
	if (all === 0) return { groups: [], note: 'Not recorded' };
	const drawn = mix.drawn[index];
	// A share bar's part is a share of the bar; a count bar's is a share of every article.
	const whole = mix.measure === 'share' ? drawn : all;
	const stacked: KeyEntry[] = mix.parts.map((part) => {
		const share = shareOf(part.counts[index], whole, floor);
		const tallied = count(part.counts[index]);
		return { label: part.label, swatch: part.fill, value: share === null ? tallied : `${tallied} (${percent(share)})` };
	});
	const aside: KeyEntry[] = mix.aside.map((entry) => ({
		label: entry.label, swatch: 'var(--color-text-tertiary)', mark: 'outline',
		value: `${count(entry.counts[index])} of ${count(all)}`
	}));
	return {
		groups: [stacked, aside],
		note: mix.measure === 'count' || drawn >= floor ? undefined
			: `Too few to split: ${count(drawn)} ${drawn === 1 ? 'article' : 'articles'} ${mix.barOf}, and a share needs ${floor}.`
	};
}
