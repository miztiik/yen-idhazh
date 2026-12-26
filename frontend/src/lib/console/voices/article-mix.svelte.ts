/** Which runs or UTC days do a tab's article mix panels draw, and what do they share? */
import type { Row } from '../../data/slice-shapes';
import type { ChartConfig } from '../../server/config';
import { useHardwareSelection, type HardwareSelection } from '../machine/hardware-selection.svelte';
import type { HardwareGrain, SlotRows } from '../machine/hardware-slots';
import { RUN_GRAIN_COLLAPSE_DAYS } from '../project-run-day-series';
import type { Range } from '../queries/window';
import { articleSlots } from './article-mix';
import { datesOf, evidenceOf, rowsOf, type Answer } from './record';

export interface MixView {
	readonly slots: readonly SlotRows<Row>[];
	readonly selection: HardwareSelection;
	readonly grain: HardwareGrain;
	/** A long window draws days only. */
	readonly collapsed: boolean;
	readonly onGrain: (grain: HardwareGrain) => void;
	/** The fewest articles a share is drawn from. */
	readonly floor: number;
	readonly answer: Answer;
	readonly notes: readonly string[];
	readonly chart: ChartConfig;
}

/** Call during component setup. */
export function useArticleMix(source: () => { answer: Answer; range: Range | null }, floor: number,
	chart: () => ChartConfig) {
	let grain = $state<HardwareGrain>('run');
	const calendar = $derived.by(() => {
		const { range } = source();
		return range === null ? [] : datesOf(range);
	});
	const collapsed = $derived(calendar.length >= RUN_GRAIN_COLLAPSE_DAYS);
	const drawn = $derived<HardwareGrain>(collapsed ? 'day' : grain);
	const slots = $derived(articleSlots(rowsOf(source().answer), calendar, drawn));
	const selection = useHardwareSelection(() => slots, (index) => slots[index].rows.length > 0);
	const onGrain = (next: HardwareGrain) => {
		grain = next;
		selection.clear();
	};
	const view = $derived.by((): MixView => {
		const { answer, range } = source();
		return { slots, selection, grain: drawn, collapsed, onGrain, floor, answer, notes: evidenceOf(answer, range), chart: chart() };
	});
	return { get view() { return view; } };
}
