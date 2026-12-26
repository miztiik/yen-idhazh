/** Which blocks, day notes, key and readout does the canary runs chart draw? */
import { ruleEvents, type ModelRule } from '../../charts/d3/model-rule';
import type { StatusBlockDay, StatusBlockItem } from '../../charts/d3/statusBlocks';
import { readoutOf, type Readout } from '../../charts/readout';
import { clockTime, longDate } from '../../format';
import type { OperationsBlockRules } from '../operations/status-block-rules';
import { DAY_TONES, OUTCOME_MARKS } from './canary-outcome-marks';
import type { CanaryResult } from './read-canary-results';
import { attackGotThrough, type CanaryDay, type DayOutcome } from './summarize-canary-days';

export type CanaryGrain = 'day' | 'run';

/** The shared block layout with larger canary squares, at one height so changing view never moves the page. */
export function canaryBlockRules(
	base: OperationsBlockRules,
	knobs: Readonly<Record<'canary_box_max_px' | 'canary_max_sub_cols' | 'canary_plot_height_px', number>>
): OperationsBlockRules {
	return {
		...base,
		boxMaxPx: knobs.canary_box_max_px,
		maxSubCols: knobs.canary_max_sub_cols,
		minPlotHeightPx: knobs.canary_plot_height_px,
		maxPlotHeightPx: knobs.canary_plot_height_px
	};
}

/** Outcomes the key always lists, then those it lists only when they happened. */
const ALWAYS: readonly DayOutcome[] = ['neutralized-model', 'neutralized-filter', 'succeeded', 'filter-missed', 'waiting', 'not-run'];
const WHEN_SEEN: readonly DayOutcome[] = ['unjudged', 'pending'];

const shownAs = (outcome: DayOutcome): DayOutcome => outcome === 'no-result' ? 'not-run' : outcome;
const times = (results: readonly CanaryResult[]) => results.map((result) => clockTime(result.at)).join(', ');

/** When the attack got through, at what time; else how many runs planted it. */
export function runNote(results: readonly CanaryResult[]): string {
	const through = results.filter((result) => attackGotThrough(result.outcome));
	if (through.length > 0) return `at ${times(through)}`;
	return results.length === 0 ? '' : results.length === 1 ? '1 run' : `${results.length} runs`;
}

function block(id: string, label: string, outcome: DayOutcome, when: string): StatusBlockItem {
	const mark = OUTCOME_MARKS[outcome];
	const detail = `${label}: ${mark.label}${when ? ` (${when})` : ''}`;
	return { id, tone: shownAs(outcome), fill: mark.fill, pattern: mark.pattern, label, detail };
}

/** A day's results, one list per run, in the order the runs first reported. */
function runsOf(day: CanaryDay): CanaryResult[][] {
	const runs = new Map<string, CanaryResult[]>();
	for (const result of day.results) runs.set(result.runId, [...runs.get(result.runId) ?? [], result]);
	const order = new Map(day.expected.map((canary, at) => [canary.id, at]));
	return [...runs.values()].map((run) => run.sort((a, b) => (order.get(a.canaryId) ?? 0) - (order.get(b.canaryId) ?? 0)));
}

/** How many canaries by day, or results by run, ended each way. */
function countOutcomes(day: CanaryDay, grain: CanaryGrain): Map<DayOutcome, number> {
	const counts = new Map<DayOutcome, number>();
	const outcomes: Iterable<DayOutcome> = grain === 'day' ? day.outcomes.values() : day.results.map((result) => result.outcome);
	for (const outcome of outcomes) counts.set(shownAs(outcome), (counts.get(shownAs(outcome)) ?? 0) + 1);
	return counts;
}

export function canaryKey(day: CanaryDay, grain: CanaryGrain) {
	const counts = countOutcomes(day, grain);
	return [...ALWAYS, ...WHEN_SEEN.filter((outcome) => counts.has(outcome))]
		.map((outcome) => ({ outcome, mark: OUTCOME_MARKS[outcome], count: counts.get(outcome) ?? 0 }));
}

export function canaryList(day: CanaryDay) {
	return day.expected.map((canary) => {
		const outcome = day.outcomes.get(canary.id)!;
		return {
			id: canary.id, label: canary.label, mark: OUTCOME_MARKS[outcome],
			note: runNote(day.results.filter((result) => result.canaryId === canary.id))
		};
	});
}

export function canaryBlocks(
	days: readonly CanaryDay[], grain: CanaryGrain, hovered: StatusBlockItem | null = null, rule?: ModelRule
): { days: StatusBlockDay[]; readout: Readout } {
	const labels = new Map(days.flatMap((day) => day.expected.map((canary) => [canary.id, canary.label] as const)));
	const blocks: StatusBlockDay[] = days.map((day) => {
		const runs = grain === 'run' ? runsOf(day) : null;
		const items = runs === null
			? day.expected.map((canary) => block(`${day.day}/${canary.id}`, canary.label, day.outcomes.get(canary.id)!,
				runNote(day.results.filter((result) => result.canaryId === canary.id))))
			: runs.flat().map((result) => block(`${day.day}/${result.runId}/${result.canaryId}`,
				labels.get(result.canaryId) ?? result.canaryId, result.outcome, clockTime(result.at)));
		return {
			date: day.day,
			unavailable: false,
			items,
			...(runs === null || runs.length === 0 ? {} : { groups: runs.map((run) => run.length) }),
			...(day.expected.length === 0 ? {} : {
				header: { text: `${day.ran}/${day.expected.length}`, fill: DAY_TONES[day.tone].fill }
			}),
			...(day.runs === 0 ? {} : { footer: day.runs === 1 ? '1 run' : `${day.runs} runs` })
		};
	});
	const changed = rule === undefined ? null : ruleEvents(rule, days.map((day) => day.day)).lines;
	// The key under the chart counts the outcomes, so the readout carries the day's facts only.
	const readout = readoutOf({
		type: 'statusBlocks',
		columns: days.map((day) => longDate(day.day)),
		series: [
			{
				label: 'Canaries run', swatch: null, format: String,
				values: days.map((day) => day.expected.length === 0 ? null : `${day.ran} of ${day.expected.length}`)
			},
			{ label: 'Digest runs', swatch: null, format: String, values: days.map((day) => day.runs) }
		],
		events: {
			lines: days.map((day, at) => [
				...changed?.[at] ?? [],
				...hovered !== null && blocks[at]!.items.some((item) => item.id === hovered.id)
					? [{ label: 'Canary', value: hovered.detail, swatch: hovered.fill }]
					: day.expected.length === 0 ? [] : [{ label: 'Day', value: DAY_TONES[day.tone].words, swatch: DAY_TONES[day.tone].fill }]
			])
		},
		notMeasured: 'No canaries yet',
		resting: 'last'
	});
	return { days: blocks, readout };
}
