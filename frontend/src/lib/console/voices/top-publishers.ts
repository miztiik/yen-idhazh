/** Which publishers supplied the most published articles in each run or UTC day? */
import type { Row } from '../../data/slice-shapes';
import type { SlotRows } from '../machine/hardware-slots';
import { namesEnough, publisherTally } from './publisher-articles';
import { shareHeadline, total, type SlotMix } from './slot-mix';

/** Each slot ranks its own largest publishers; a slot with too few names recorded draws nothing. */
export function topPublishersChart(slots: readonly SlotRows<Row>[], limit: number, floor: number,
	minIdentifiedPct: number, names: Readonly<Record<string, string>>): SlotMix {
	const ranked = slots.map((slot) => {
		const tally = publisherTally(slot.rows);
		return namesEnough(tally, minIdentifiedPct)
			? { tally, top: [...tally.counts].sort(([a, x], [b, y]) => y - x || a.localeCompare(b)).slice(0, limit) }
			: null;
	});
	const parts = Array.from({ length: limit }, (_, rank) => ({
		label: `${rank + 1}.`, fill: `var(--chart-segment-${rank + 1})`,
		counts: ranked.map((slot) => slot?.top[rank]?.[1] ?? 0),
		names: ranked.map((slot) => {
			const id = slot?.top[rank]?.[0];
			return id === undefined ? '' : names[id] ?? id;
		})
	}));
	const drawn = ranked.map((_, index) => total(parts.map((part) => part.counts[index])));
	const totals = ranked.map((slot) => slot?.tally.articles ?? 0);
	const others = ranked.map((slot, index) => slot === null ? 0 : slot.tally.identified - drawn[index]);
	const unnamed = ranked.map((slot) => slot === null ? 0 : slot.tally.articles - slot.tally.identified);
	return {
		id: 'top-publishers', title: null, about: [], measure: 'share-of-all', stackOrder: 'series', parts,
		aside: [{ label: 'All other publishers', counts: others },
			...(unnamed.some(Boolean) ? [{ label: 'Publisher not recorded', counts: unnamed }] : [])],
		drawn, totals, headline: shareHeadline(`Share from the top ${limit} publishers`, drawn, totals, floor)
	};
}
