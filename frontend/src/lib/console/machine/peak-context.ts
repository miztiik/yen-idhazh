/** What was the most context any Digest model server held in each run or UTC day? */
import { max } from 'd3-array';
import type { Row } from '../../data/ledger';
import { SERVING_SERIES } from '../../data/serving-metric-columns';
import { finiteCell } from '../rates';
import { hardwareSlots, type HardwareGrain } from './hardware-slots';

/** Keyed like the prompt slots; a run or day with no reading has no entry. */
export function peakContext(rows: readonly Row[], calendar: readonly string[], grain: HardwareGrain): Map<string, number> {
	const slots = hardwareSlots(rows, calendar, grain, (row) => ({ date: row.date, runId: row.run_id }));
	return new Map(slots.flatMap(({ key, rows: servers }) => {
		const peak = max(servers, (row) => finiteCell(row[SERVING_SERIES.contextPeak]));
		return peak === undefined ? [] : [[key, peak] as const];
	}));
}
