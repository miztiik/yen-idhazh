/** Count runner jobs by L3 cache into daily and per-run stacks. */
import type { FleetView } from '../../charts/fleet-cache';
import type { SeriesInput } from '../../charts/d3/dateSeries';
import { hardwareSlots, type HardwareGrain, type SlotRows } from './hardware-slots';

type RunnerJob = FleetView['jobs'][number];

export interface RunnerSlot extends SlotRows<RunnerJob> {
	counts: ReadonlyMap<string, number>;
}

export function runnerSlots(jobs: readonly RunnerJob[], calendar: readonly string[], grain: HardwareGrain): RunnerSlot[] {
	return hardwareSlots(jobs, calendar, grain, (job) => job).map((slot) => {
		const counts = new Map<string, number>();
		for (const job of slot.rows) counts.set(job.row, (counts.get(job.row) ?? 0) + 1);
		return { ...slot, counts };
	});
}

export function placementSeries(view: FleetView, slots: readonly RunnerSlot[]): SeriesInput[] {
	return view.rows.map((row) => ({
		label: row.label, token: row.token, fill: row.colour,
		points: slots.map((slot) => ({ date: slot.date, key: slot.key, value: slot.counts.get(row.key) ?? null }))
	}));
}
