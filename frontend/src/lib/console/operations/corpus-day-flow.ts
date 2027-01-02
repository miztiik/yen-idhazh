/** What did the corpus hold, take in, remove and turn away on one UTC day, and on the day before? */
import type { Row } from '../../data/slice-shapes';
import { clockUtc, dayMonth } from '../../format';
import { corpusCount, sumCorpusCounts } from './corpus-run-rows';

export interface CorpusDayTotals {
	readonly day: string;
	/** Articles added by completed updates; null when none completed. */
	readonly added: number | null;
	readonly removed: number | null;
	/** Turned away by the quality checks in completed updates. */
	readonly quality: number | null;
	readonly stored: number | null;
	readonly capacity: number | null;
}

export interface CorpusDayFlow {
	readonly now: CorpusDayTotals;
	readonly before: CorpusDayTotals | null;
	/** "31 Dec", or "31 Dec by 15:18 UTC" while the shown day is still running. */
	readonly beforeLabel: string | null;
}

/** Total one day's receipts up to the UTC clock `until`, beside the last verified count by then. */
export function corpusDayTotals(receipts: readonly Row[], day: string, until: string | null = null): CorpusDayTotals {
	const soFar = receipts.filter((run) => String(run.date) < day ||
		(String(run.date) === day && (until === null || String(run.observed_at_utc).slice(11) <= until)));
	const runs = soFar.filter((run) => String(run.date) === day);
	const completed = runs.filter((run) => corpusCount(run.new_rows) !== null);
	const held = soFar.findLast((run) => corpusCount(run.rows_after) !== null) ?? null;
	return {
		day,
		added: sumCorpusCounts(completed, 'new_rows'),
		removed: sumCorpusCounts(runs, 'evicted_rows'),
		quality: sumCorpusCounts(completed, 'quality_rejected_items'),
		stored: held === null ? null : corpusCount(held.rows_after),
		capacity: held === null ? null : corpusCount(held.capacity_rows)
	};
}

/** The shown day (else the newest with runs) beside the one before, at the same hour while today still runs. */
export function corpusDayFlow(
	receipts: readonly Row[],
	calendar: readonly string[],
	shownDay: string | null,
	todayUtc: string | null
): CorpusDayFlow | null {
	const held = new Set(receipts.map((run) => String(run.date)));
	const days = calendar.filter((day) => held.has(day));
	const day = shownDay ?? days.at(-1);
	if (day === undefined) return null;
	const previous = days.findLast((entry) => entry < day) ?? null;
	const running = day === todayUtc ? receipts.findLast((run) => String(run.date) === day) : undefined;
	const until = running === undefined ? null : String(running.observed_at_utc).slice(11);
	return {
		now: corpusDayTotals(receipts, day),
		before: previous === null ? null : corpusDayTotals(receipts, previous, until),
		beforeLabel: previous === null ? null : running === undefined ? dayMonth(previous)
			: `${dayMonth(previous)} by ${clockUtc(String(running.observed_at_utc))}`
	};
}
