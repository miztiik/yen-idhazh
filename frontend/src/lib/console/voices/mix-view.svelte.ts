/** Which runs or UTC days does a mix panel draw, and which of them is read? */
import type { ChartConfig } from '../../server/config';
import { useHardwareSelection, type HardwareSelection } from '../machine/hardware-selection.svelte';
import type { HardwareGrain, HardwareSlot } from '../machine/hardware-slots';
import { RUN_GRAIN_COLLAPSE_DAYS } from '../project-run-day-series';
import type { stateOf } from './record';

export interface MixSource<T extends HardwareSlot> {
	/** UTC days the window covers. */
	readonly days: number;
	/** The record keeps days, never runs, so there is no grain to choose. */
	readonly dayOnly?: boolean;
	readonly slots: (grain: HardwareGrain) => readonly T[];
	readonly state: ReturnType<typeof stateOf>;
	readonly loading: boolean;
	readonly notes: readonly string[];
}

export interface MixView<T extends HardwareSlot = HardwareSlot>
	extends Pick<MixSource<T>, 'state' | 'loading' | 'notes' | 'dayOnly'> {
	readonly slots: readonly T[];
	readonly selection: HardwareSelection;
	readonly grain: HardwareGrain;
	/** A long window draws days only. */
	readonly collapsed: boolean;
	readonly onGrain: (grain: HardwareGrain) => void;
	/** The fewest articles a share is drawn from. */
	readonly floor: number;
	readonly chart: ChartConfig;
	/** Whether any slot recorded something. */
	readonly recorded: boolean;
}

/** Call during component setup. */
export function useMixView<T extends HardwareSlot>(source: () => MixSource<T>, recorded: (slot: T) => boolean,
	floor: number, chart: () => ChartConfig, initialGrain: HardwareGrain = 'run') {
	let grain = $state<HardwareGrain>(initialGrain);
	const current = $derived.by(source);
	const collapsed = $derived(current.dayOnly === true || current.days >= RUN_GRAIN_COLLAPSE_DAYS);
	const drawn = $derived<HardwareGrain>(collapsed ? 'day' : grain);
	const slots = $derived(current.slots(drawn));
	const selection = useHardwareSelection(() => slots, (index) => recorded(slots[index]));
	const onGrain = (next: HardwareGrain) => {
		grain = next;
		selection.clear();
	};
	const view = $derived<MixView<T>>({
		slots, selection, grain: drawn, collapsed, onGrain, floor, state: current.state, loading: current.loading,
		notes: current.notes, dayOnly: current.dayOnly, chart: chart(), recorded: slots.some(recorded)
	});
	return { get view() { return view; } };
}
