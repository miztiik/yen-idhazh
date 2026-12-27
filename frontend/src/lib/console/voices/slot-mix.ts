/** How does each run or UTC day split into named parts, and what do its bars, key and headline say? */
import type { SeriesInput } from '../../charts/d3/dateSeries';
import type { ReadoutLine } from '../../charts/readout';
import type { HardwareGrain, HardwareSlot } from '../machine/hardware-slots';

export interface MixCount {
	readonly label: string;
	/** What each slot counts for this part. */
	readonly counts: readonly number[];
}

/** Bars split each slot into shares, or count it. */
type Measure =
	| { readonly measure: 'share'; /** What an article in a bar is. */ readonly barOf: string }
	| { readonly measure: 'count'; /** The y scale charts side by side share. */ readonly ceiling?: number };

export type SlotMix = Measure & {
	readonly id: string;
	/** The question the model was asked, where the panel title does not already say it. */
	readonly title: string | null;
	/** What each label means, as the model is told. */
	readonly about: readonly string[];
	readonly headline: {
		readonly label: string;
		readonly unit: 'share' | 'count';
		readonly values: readonly (number | null)[];
	};
	readonly stackOrder: 'series' | 'descending';
	/** The parts the bars stack. */
	readonly parts: readonly (MixCount & { readonly fill: string })[];
	/** Parts the bars leave out; the key still counts them. */
	readonly aside: readonly MixCount[];
	/** What each slot's bar counts. */
	readonly drawn: readonly number[];
	/** Everything each slot recorded. */
	readonly totals: readonly number[];
};

/** A share of too few readings misleads, so below the floor there is none. */
export function shareOf(count: number, of: number, floor: number): number | null {
	return of >= floor ? (count / of) * 100 : null;
}

export function percent(value: number): string {
	return value > 0 && value < 1 ? '<1%' : `${Math.round(value)}%`;
}

export const total = (counts: readonly number[]) => counts.reduce((sum, count) => sum + count, 0);

export function shareHeadline(label: string, counts: readonly number[], of: readonly number[], floor: number): SlotMix['headline'] {
	return { label, unit: 'share', values: counts.map((count, index) => shareOf(count, of[index], floor)) };
}

/** Later runs add to today's counts, so a count on a day still running is not compared with a whole day. */
export function countStillGrowing(headline: SlotMix['headline'], grain: HardwareGrain, date: string | undefined,
	today: string | null): boolean {
	return headline.unit === 'count' && grain === 'day' && date === today;
}

export function mixSeries(mix: SlotMix, slots: readonly HardwareSlot[], floor: number,
	count: (value: number) => string): SeriesInput[] {
	return mix.parts.map((part) => ({
		// The fill paints the bars; the token is only the fallback the type asks for.
		label: part.label, token: '--chart-1', fill: part.fill, unit: mix.measure === 'share' ? '%' : undefined,
		points: slots.map((slot, index) => {
			const at = { date: slot.date, key: slot.key };
			const counted = part.counts[index];
			if (mix.measure === 'count') {
				return mix.totals[index] === 0 ? { ...at, value: null } : { ...at, value: counted, shown: count(counted) };
			}
			const value = shareOf(counted, mix.drawn[index], floor);
			return value === null ? { ...at, value } : { ...at, value, shown: `${percent(value)} (${count(counted)})` };
		})
	}));
}

type KeyEntry = ReadoutLine & { readonly mark?: 'outline' };

/** The reading under a chart: every part of one slot, with what the bars leave out beside it. */
export function mixKey(mix: SlotMix, index: number, floor: number, count: (value: number) => string):
	{ groups: KeyEntry[][]; note: string | undefined } {
	const all = mix.totals[index] ?? 0;
	if (all === 0) return { groups: [], note: 'Not recorded' };
	const drawn = mix.drawn[index];
	// A share bar's part is a share of the bar; a count bar's is a share of everything.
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
