/** Which voices supplied the most published articles, and how many in each run or UTC day? */
import type { Row } from '../../data/slice-shapes';
import type { SlotRows } from '../machine/hardware-slots';
import { tally } from './article-mix';
import { wordOf } from './record';
import { shareHeadline, type SlotMix } from './slot-mix';

/** The window's largest voices, each counted once per article however many runs filed it. */
export function topVoicesChart(slots: readonly SlotRows<Row>[], limit: number, floor: number): SlotMix {
	const voiceOf = new Map(slots.flatMap((slot) => slot.rows.map((row) => [row.item_id, wordOf(row.source_id)] as const)));
	const articles = new Map<string, number>();
	for (const voice of voiceOf.values()) articles.set(voice, (articles.get(voice) ?? 0) + 1);
	const top = [...articles].sort(([a, x], [b, y]) => y - x || a.localeCompare(b)).slice(0, limit)
		.map(([voice], index) => ({ id: voice, label: voice, fill: `var(--chart-segment-${index + 1})` }));
	const split = tally(slots, 'source_id', top, [], 'All other voices');
	return {
		id: 'top-voices', title: null, about: [], measure: 'count', stackOrder: 'descending', ...split,
		headline: shareHeadline(`Share from the top ${top.length}`, split.drawn, split.totals, floor)
	};
}
