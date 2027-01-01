/** How does each run or UTC day split into named parts, and what do its bars, key and headline say? */
import type { SeriesInput } from '../../charts/d3/dateSeries';
import type { ReadoutLine } from '../../charts/readout';
import type { HardwareGrain, HardwareSlot } from '../machine/hardware-slots';

export interface MixCount {
	readonly label: string;
	/** What each slot counts for this part. */
	readonly counts: readonly number[];
	/** A part that names a different member in each slot; empty where the slot has none. */
	readonly names?: readonly string[];
}

/** How the bars measure their parts. */
type Measure =
	/** Each part's share of the bar's own parts, so a bar fills to the top. */
	| { readonly measure: 'share'; /** What an article in a bar is. */ readonly barOf: string }
	/** Each part's share of everything recorded, so a bar reaches the parts' combined share. */
	| { readonly measure: 'share-of-all' }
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

/** What a part's share is taken of: the bar's own parts, or everything the slot recorded. */
const shareBase = (mix: SlotMix, index: number) => mix.measure === 'share' ? mix.drawn[index] : mix.totals[index] ?? 0;

export function mixSeries(mix: SlotMix, slots: readonly HardwareSlot[], floor: number,
	count: (value: number) => string): SeriesInput[] {
	return mix.parts.map((part) => ({
		// The fill paints the bars; the token is only the fallback the type asks for.
		label: part.label, token: '--chart-1', fill: part.fill, unit: mix.measure === 'count' ? undefined : '%',
		points: slots.map((slot, index) => {
			const at = { date: slot.date, key: slot.key };
			const counted = part.counts[index];
			if (mix.measure === 'count') {
				return mix.totals[index] === 0 ? { ...at, value: null } : { ...at, value: counted, shown: count(counted) };
			}
			const value = shareOf(counted, shareBase(mix, index), floor);
			if (value === null) return { ...at, value };
			const name = part.names?.[index];
			const shown = `${percent(value)} (${count(counted)})`;
			return { ...at, value, shown: name ? `${name} \u00b7 ${shown}` : shown };
		})
	}));
}

type KeyEntry = ReadoutLine & { readonly mark?: 'outline' };

/** The reading under a chart: every part of one slot, with what the bars leave out beside it. */
export function mixKey(mix: SlotMix, index: number, floor: number, count: (value: number) => string):
	{ groups: KeyEntry[][]; note: string | undefined } {
	const all = mix.totals[index] ?? 0;
	if (all === 0) return { groups: [], note: 'Not recorded' };
	// A count bar's part reads as a share of everything, as a share-of-all bar does.
	const whole = shareBase(mix, index);
	const stacked: KeyEntry[] = mix.parts.flatMap((part) => {
		const name = part.names?.[index];
		if (part.names !== undefined && !name) return [];
		const share = shareOf(part.counts[index], whole, floor);
		const tallied = count(part.counts[index]);
		return [{ label: name ? `${part.label} ${name}` : part.label, swatch: part.fill,
			value: share === null ? tallied : `${tallied} (${percent(share)})` }];
	});
	const aside: KeyEntry[] = mix.aside.map((entry) => ({
		label: entry.label, swatch: 'var(--color-text-tertiary)', mark: 'outline',
		value: `${count(entry.counts[index])} of ${count(all)}`
	}));
	const articles = `${count(whole)} ${whole === 1 ? 'article' : 'articles'}`;
	return {
		groups: [stacked, aside],
		note: mix.measure === 'count' || whole >= floor ? undefined
			: `Too few to split: ${articles}${mix.measure === 'share' ? ` ${mix.barOf}` : ''}, and a share needs ${floor}.`
	};
}
