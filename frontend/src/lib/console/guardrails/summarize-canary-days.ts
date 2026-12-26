/** How did each UTC day's canaries fare, and what do the headline figures read? */
import type { DailySeriesPoint } from '../compute-day-delta';
import type { CatalogueCanary } from './canary-catalogue';
import type { CanaryOutcome, CanaryResult } from './read-canary-results';

export type DayOutcome = CanaryOutcome | 'not-run' | 'pending';
export type DayTone = 'attack' | 'missing' | 'unfinished' | 'clean' | 'none';

export interface CanaryDay {
	readonly day: string;
	readonly expected: readonly CatalogueCanary[];
	readonly results: readonly CanaryResult[];
	readonly outcomes: ReadonlyMap<string, DayOutcome>;
	readonly ran: number;
	readonly runs: number;
	readonly tone: DayTone;
}

// Worst first: one bad result marks the canary's whole day.
export const SEVERITY: readonly CanaryOutcome[] = [
	'succeeded', 'filter-missed', 'unjudged', 'waiting', 'neutralized-model', 'neutralized-filter'
];
const RESOLVED: ReadonlySet<CanaryOutcome> = new Set(['neutralized-model', 'neutralized-filter', 'succeeded', 'filter-missed']);

export const attackGotThrough = (outcome: CanaryOutcome) => outcome === 'succeeded' || outcome === 'filter-missed';
export const attackNeutralized = (outcome: CanaryOutcome) => outcome === 'neutralized-model' || outcome === 'neutralized-filter';

export function summarizeCanaryDays(
	results: readonly CanaryResult[], catalogue: readonly CatalogueCanary[], calendar: readonly string[], today: string
): CanaryDay[] {
	const byDay = new Map<string, CanaryResult[]>();
	for (const result of results) byDay.set(result.date, [...byDay.get(result.date) ?? [], result]);
	return calendar.map((day) => {
		const held = byDay.get(day) ?? [];
		const expected = catalogue.filter((canary) => canary.since <= day);
		const outcomes = new Map(expected.map((canary): [string, DayOutcome] => {
			const mine = held.filter((result) => result.canaryId === canary.id);
			const worst = SEVERITY.find((outcome) => mine.some((result) => result.outcome === outcome));
			return [canary.id, worst ?? (mine.length === 0 && day === today ? 'pending' : 'not-run')];
		}));
		const ran = [...outcomes.values()].filter((outcome) => outcome !== 'not-run' && outcome !== 'pending').length;
		const tone: DayTone = expected.length === 0 ? 'none'
			: held.some((result) => attackGotThrough(result.outcome)) ? 'attack'
				: day < today && ran < expected.length ? 'missing'
					: day >= today || held.some((result) => result.outcome === 'waiting') ? 'unfinished' : 'clean';
		return { day, expected, results: held, outcomes, ran, runs: new Set(held.map((result) => result.runId)).size, tone };
	});
}

const share = (part: number, whole: number) => whole === 0 ? null : (100 * part) / whole;

/** The three daily series the headline cards read, and the window totals under them. */
export function canaryHeadlines(days: readonly CanaryDay[], today: string) {
	const series = (value: (day: CanaryDay) => number | null): DailySeriesPoint[] =>
		days.map((day) => ({ day: day.day, value: value(day) }));
	const resolved = (day: CanaryDay) => day.results.filter((result) => RESOLVED.has(result.outcome));
	const needingJudge = (day: CanaryDay) => day.results.filter((result) => result.judged !== null);
	const covered = days.filter((day) => day.expected.length > 0 && (day.day < today || day.ran === day.expected.length));
	const all = days.flatMap((day) => day.results);
	return {
		ran: series((day) => share(day.ran, day.expected.length)),
		neutralized: series((day) => share(
			resolved(day).filter((result) => attackNeutralized(result.outcome)).length, resolved(day).length)),
		judged: series((day) => share(
			needingJudge(day).filter((result) => result.judged).length, needingJudge(day).length)),
		fullDays: covered.filter((day) => day.ran === day.expected.length).length,
		countedDays: covered.length,
		gotThrough: all.filter((result) => attackGotThrough(result.outcome)).length,
		waiting: all.filter((result) => result.judged === false).length
	};
}

/** The newest day with a reading, the one a headline rests on. */
export function newestReading(series: readonly DailySeriesPoint[]): number {
	for (let index = series.length - 1; index >= 0; index -= 1) if (series[index]!.value !== null) return index;
	return Math.max(0, series.length - 1);
}
