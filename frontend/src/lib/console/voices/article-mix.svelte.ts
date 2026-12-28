/** Which runs or UTC days do a tab's article mix panels draw, and what do they share? */
import type { Row } from '../../data/slice-shapes';
import type { ChartConfig } from '../../server/config';
import type { SlotRows } from '../machine/hardware-slots';
import type { Range } from '../queries/window';
import { articleSlots } from './article-mix';
import { useMixView } from './mix-view.svelte';
import { datesOf, evidenceOf, rowsOf, stateOf, type Answer } from './record';

/** Call during component setup. */
export function useArticleMix(source: () => { answer: Answer; range: Range | null }, floor: number,
	chart: () => ChartConfig) {
	return useMixView<SlotRows<Row>>(() => {
		const { answer, range } = source();
		const calendar = range === null ? [] : datesOf(range);
		const rows = rowsOf(answer);
		return {
			days: calendar.length, slots: (grain) => articleSlots(rows, calendar, grain),
			state: stateOf(answer), loading: false, notes: evidenceOf(answer, range)
		};
	}, (slot) => slot.rows.length > 0, floor, chart);
}
