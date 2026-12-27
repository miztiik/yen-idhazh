/** Which rows, squares and key does one canary group's day grid draw? */
import type { ReadoutLine } from '../../charts/readout';
import type { CatalogueCanary } from './canary-catalogue';
import { OUTCOME_MARKS } from './canary-outcome-marks';
import { runNote } from './draw-canary-blocks';
import type { CanaryOutcome, CanaryResult } from './read-canary-results';
import { attackGotThrough, SEVERITY, type CanaryDay, type DayOutcome } from './summarize-canary-days';

const rank = (outcome: CanaryOutcome) => {
	const at = SEVERITY.indexOf(outcome);
	return at < 0 ? SEVERITY.length : at;
};

const ofCanaries = (day: CanaryDay, canaries: readonly CatalogueCanary[]): CanaryResult[] => {
	const ids = new Set(canaries.map((canary) => canary.id));
	return day.results.filter((result) => ids.has(result.canaryId));
};

/** A count of the attacks that got through, then one row per canary with a square per run, worst first. */
export function canaryGridLanes(days: readonly CanaryDay[], canaries: readonly CatalogueCanary[], figure: string) {
	const counts = {
		name: figure,
		dividerBelow: true,
		cells: days.map((day) => {
			const results = ofCanaries(day, canaries);
			const through = results.filter((result) => attackGotThrough(result.outcome)).length;
			const ran = results.length > 0;
			return {
				figure: { text: ran ? String(through) : '-', alarm: through > 0 },
				text: ran ? String(through) : 'No runs',
				draw: canaries.some((canary) => canary.since <= day.day)
			};
		})
	};
	const rows = canaries.map((canary) => ({
		name: canary.label,
		help: canary.about,
		helpOnName: true,
		inReadout: false,
		cells: days.map((day) => {
			const outcome = day.outcomes.get(canary.id);
			if (outcome === undefined) return { draw: false, text: 'Not added yet' };
			const results = ofCanaries(day, [canary]).sort((a, b) => rank(a.outcome) - rank(b.outcome));
			const mark = OUTCOME_MARKS[outcome];
			return {
				marks: results.length === 0 ? [mark] : results.map((result) => OUTCOME_MARKS[result.outcome]),
				text: results.length === 0 ? mark.label : `${mark.label} (${runNote(results)})`,
				completionSwatch: mark.fill
			};
		})
	}));
	return [counts, ...rows];
}

/** What a day's readout names: each canary that got through, was not judged or did not run. */
export function canaryGridNotes(days: readonly CanaryDay[], canaries: readonly CatalogueCanary[]): ReadoutLine[][] {
	return days.map((day) => canaries.flatMap((canary) => {
		const outcome = day.outcomes.get(canary.id);
		if (outcome !== 'succeeded' && outcome !== 'filter-missed' && outcome !== 'unjudged' && outcome !== 'not-run') {
			return [];
		}
		const mark = OUTCOME_MARKS[outcome];
		const when = outcome === 'succeeded' || outcome === 'filter-missed' ? ` ${runNote(ofCanaries(day, [canary]))}` : '';
		return [{ label: canary.label, value: `${mark.label}${when}`, swatch: mark.fill }];
	}));
}

/** How the group's runs ended on one day; a canary that did not run counts once. */
export function canaryGridCounts(day: CanaryDay, canaries: readonly CatalogueCanary[], listed: readonly DayOutcome[]) {
	const results = ofCanaries(day, canaries).filter((result) => result.outcome !== 'no-result');
	const counts = new Map<DayOutcome, number>();
	const add = (outcome: DayOutcome) => counts.set(outcome, (counts.get(outcome) ?? 0) + 1);
	for (const result of results) add(result.outcome);
	for (const canary of canaries) {
		const outcome = day.outcomes.get(canary.id);
		if (outcome === 'not-run' || outcome === 'pending') add(outcome);
	}
	const seen = [...counts.keys()].filter((outcome) => !listed.includes(outcome));
	return {
		canaries: canaries.filter((canary) => day.outcomes.has(canary.id)).length,
		results: results.length,
		key: [...listed, ...seen].map((outcome) => ({ outcome, mark: OUTCOME_MARKS[outcome], count: counts.get(outcome) ?? 0 }))
	};
}
