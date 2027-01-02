/** How many publishers did each UTC day carry, and which days sit far from the days before? */
import { findDeviations, type Baseline, type DeviationRules } from '../../charts/flag-deviations/find-deviations';
import type { Row } from '../../data/slice-shapes';
import type { SlotRows } from '../machine/hardware-slots';
import { namesEnough, publisherTally } from './publisher-articles';

export interface BreadthRules extends DeviationRules {
	readonly minIdentifiedPct: number;
}

export interface BreadthDay {
	readonly date: string;
	/** Null where too few articles name a publisher to count them. */
	readonly publishers: number | null;
	readonly articles: number;
	readonly baseline: Baseline | null;
}

/** The day still filling is neither compared nor counted as history. */
export function publisherBreadth(days: readonly SlotRows<Row>[], openDay: string | null,
	rules: BreadthRules): BreadthDay[] {
	const counted = days.map(({ date, rows }) => {
		const tally = publisherTally(rows);
		const publishers = namesEnough(tally, rules.minIdentifiedPct) ? tally.counts.size : null;
		return { date, publishers, articles: tally.articles };
	});
	const baselines = findDeviations(counted.map(({ date, publishers }) => date === openDay ? null : publishers), rules);
	return counted.map((day, index) => ({ ...day, baseline: baselines[index] }));
}
