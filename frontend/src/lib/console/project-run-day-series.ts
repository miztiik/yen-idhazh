/** Project fetched runs as individual items or daily summaries on a UTC calendar. */

export type RunDayGrain = 'run' | 'day';

/** From this many UTC days in a window, run-level marks fall below a readable width and charts draw one summary per day. */
export const RUN_GRAIN_COLLAPSE_DAYS = 30;

export interface RunDaySeries<Run, Item> {
	readonly byDay: ReadonlyMap<string, readonly Run[]>;
	readonly runsInWindow: readonly Run[];
	readonly items: readonly Item[];
	readonly effectiveGrain: RunDayGrain;
	readonly autoCollapsed: boolean;
}

/** Preserve run order within each day; leave empty days unplotted. */
export function projectRunDaySeries<Run, Item>(input: {
	runs: readonly Run[];
	calendar: readonly string[];
	utcDayOf: (run: Run) => string;
	requestedGrain: RunDayGrain;
	plotWidth: number;
	daySlotGutterPx: number;
	minBarSlotPx: number;
	collapseAtDays: number;
	projectRun: (run: Run, day: string, indexInDay: number, runsInDay: number) => Item;
	summarizeDay: (day: string, runs: readonly Run[]) => Item;
}): RunDaySeries<Run, Item> {
	const {
		runs, calendar, utcDayOf, requestedGrain, plotWidth, daySlotGutterPx, minBarSlotPx,
		collapseAtDays, projectRun, summarizeDay
	} = input;
	const byDay = new Map<string, Run[]>(calendar.map((day) => [day, []]));
	const runsInWindow: Run[] = [];
	let peakRuns = 1;
	for (const run of runs) {
		const dayRuns = byDay.get(utcDayOf(run));
		if (dayRuns === undefined) continue;
		dayRuns.push(run);
		runsInWindow.push(run);
		peakRuns = Math.max(peakRuns, dayRuns.length);
	}

	const slotWidth = calendar.length > 0 ? Math.max(1, plotWidth) / calendar.length : plotWidth;
	const autoCollapsed =
		calendar.length >= collapseAtDays || (slotWidth - daySlotGutterPx) / peakRuns < minBarSlotPx;
	const effectiveGrain = autoCollapsed ? 'day' : requestedGrain;
	const items: Item[] = [];
	for (const [day, dayRuns] of byDay) {
		if (effectiveGrain === 'run') {
			dayRuns.forEach((run, index) => items.push(projectRun(run, day, index, dayRuns.length)));
		} else if (dayRuns.length > 0) {
			items.push(summarizeDay(day, dayRuns));
		}
	}
	return { byDay, runsInWindow, items, effectiveGrain, autoCollapsed };
}
