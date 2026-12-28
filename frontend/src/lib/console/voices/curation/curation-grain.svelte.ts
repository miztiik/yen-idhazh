/** Keep each curation timeline's grain independent of the other panels. */
import type { HardwareGrain } from '../../machine/hardware-slots';
import { RUN_GRAIN_COLLAPSE_DAYS } from '../../project-run-day-series';
import { useWindowChoice } from '../../window-slot';

export function useCurationGrain() {
	const windowChoice = useWindowChoice();
	let requested = $state<HardwareGrain>('day');
	const collapsed = $derived(windowChoice.days >= RUN_GRAIN_COLLAPSE_DAYS);
	return {
		get collapsed() { return collapsed; },
		get value(): HardwareGrain { return collapsed ? 'day' : requested; },
		select(value: HardwareGrain) { requested = value; }
	};
}

export type CurationGrain = ReturnType<typeof useCurationGrain>;
