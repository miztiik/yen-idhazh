/** Put the original host receipts under daily and per-run L3 stacks. */
import type { FleetLine, FleetView } from '../../charts/fleet';
import type { SeriesInput } from '../../charts/d3/dateSeries';
import { hardwareSlots, type HardwareGrain, type SlotRows } from './hardware-slots';

export interface RunnerSlot extends SlotRows<FleetLine> {
	counts: ReadonlyMap<string, number>;
}

export function runnerSlots(view: Pick<FleetView, 'days' | 'lines'>, calendar: readonly string[], grain: HardwareGrain): RunnerSlot[] {
	const span = new Set(calendar);
	const receipts = view.days.flatMap((date, index) => span.has(date)
		? view.lines[index].map((job) => ({ date, job })) : []);
	return hardwareSlots(receipts, calendar, grain, ({ date, job }) => ({ date, runId: job.runId }))
		.map((slot) => {
			const counts = new Map<string, number>();
			const rows = slot.rows.map(({ job }) => {
				counts.set(job.row, (counts.get(job.row) ?? 0) + 1);
				return job;
			});
			return { ...slot, rows, counts };
		});
}

export function placementSeries(view: FleetView, slots: readonly RunnerSlot[]): SeriesInput[] {
	return view.rows.map((row) => ({
		label: row.label, token: row.parts[0].token, fill: row.colour,
		points: slots.map((slot) => ({ date: slot.date, key: slot.key, value: slot.counts.get(row.key) ?? null }))
	}));
}
