/** On each complete UTC day, how many of the offered addresses were published or lost to their source? */
import type { SourceHealthView } from '../../server/payload';
import type { HardwareSlot } from '../machine/hardware-slots';
import { shareHeadline, type SlotMix } from './slot-mix';

export interface YieldSlot extends HardwareSlot {
	readonly offered: number;
	readonly published: number;
	readonly lost: number;
}

export function yieldSlots(view: SourceHealthView): YieldSlot[] {
	const days = new Map((view.dwell_dates ?? []).map((date) => [date, { offered: 0, published: 0, lost: 0 }]));
	for (const source of view.sources) {
		for (const day of source.recent_days ?? []) {
			const sum = days.get(day.date);
			if (sum === undefined) continue;
			sum.offered += day.opportunities;
			sum.published += day.publications;
			sum.lost += day.source_failures;
		}
	}
	return [...days].map(([date, sum]) => ({ key: date, date, runId: null, ...sum }));
}

/** Published sits at the bottom and source losses on top. A record too short to judge yield draws counts. */
export function yieldChart(slots: readonly YieldSlot[], readable: boolean, floor: number): SlotMix {
	const published = slots.map((slot) => slot.published);
	const offered = slots.map((slot) => slot.offered);
	const chart = {
		id: 'source-yield', title: null, about: [], stackOrder: 'series' as const, aside: [], drawn: offered, totals: offered,
		parts: [
			{ label: 'Published', fill: 'var(--chart-run-published)', counts: published },
			{ label: 'Other unpublished', fill: 'var(--color-rule-strong)', counts: slots.map((slot) => slot.offered - slot.published - slot.lost) },
			{ label: 'Lost to the source', fill: 'var(--chart-run-failed)', counts: slots.map((slot) => slot.lost) }
		]
	};
	return readable
		? { ...chart, measure: 'share', barOf: 'offered', headline: shareHeadline('Published out of offered', published, offered, floor) }
		: { ...chart, measure: 'count', headline: { label: 'Published', unit: 'count', values: published } };
}
