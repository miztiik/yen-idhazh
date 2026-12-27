/** Duration means use the same recorded clocks and never hide overlapping rows by cancellation. */
import { test, expect } from '@playwright/test';
import { durationCohort } from '../src/lib/console/duration-cohort';
import { dateSeries } from './support/number-format';
import { frame } from '../src/lib/charts/frame';
import type { Row } from '../src/lib/data/ledger';

function clock(extra: Row = {}): Row {
	return { date: '2026-09-01', analyze_ms: 3, summarize_ms: 6,
		faithfulness_ms: 1, item_total_ms: 10, stage_gap_ms: 0,
		label_kind: 'label', label_ms: 3, summary_ms: 3, visual_plan_ms: 1, ...extra };
}

test('summarization is counted once; its calls are non-additive detail', () => {
	const result = durationCohort([clock()], ['2026-09-01']);
	expect(result.series.map((series) => series.points[0].value)).toEqual([3, 6, 1, 0]);
	expect(result.meanMs).toBe(10);
	expect(result.days[0].details.filter(({ timed }) => timed > 0).map(({ label, value }) => [label, value]))
		.toEqual([['Label call', 3], ['Summary call', 3], ['Visual planning', 1]]);
	expect(result.series.map((series) => series.label)).not.toContain('Label call');
	expect(result.days[0]).toMatchObject({ count: 1, recorded: 1, missing: 0, invalid: 0, inconsistent: 0 });
});

test('an analysis clock is a stage of its own, and its absence on an older row is zero rather than a gap in the cohort', () => {
	const older = clock({ analyze_ms: null, summarize_ms: 9 });
	const result = durationCohort([older, clock({ analyze_ms: 4, item_total_ms: 11 })], ['2026-09-01']);
	expect(result.days[0]).toMatchObject({ count: 2, recorded: 2, missing: 0, invalid: 0, inconsistent: 0, work: 10.5 });
	expect(result.series.map((series) => series.label)).toEqual(
		['Analyze', 'Summarize', 'Checking', 'Unattributed duration']);
	expect(result.series.map((series) => series.points[0].value)).toEqual([2, 7.5, 1, 0]);
	// A row whose stages and gap claim more than its work counts for nothing.
	const stale = durationCohort([clock({ analyze_ms: 4 }), clock({ analyze_ms: -1 })], ['2026-09-01']);
	expect(stale.days[0]).toMatchObject({ count: 0, inconsistent: 1, invalid: 1 });
});

test('an older row whose gap left out stages no longer recorded shows them as unnamed time', () => {
	const result = durationCohort([clock({ item_total_ms: 15 })], ['2026-09-01']);
	expect(result.days[0]).toMatchObject({ count: 1, inconsistent: 0, work: 15, unattributed: 5, overlap: 0 });
});

test('opposite gaps retain positive unnamed duration and overlap even when their signed mean is zero', () => {
	const result = durationCohort([
		clock({ stage_gap_ms: 2, item_total_ms: 12 }),
		clock({ stage_gap_ms: -2, item_total_ms: 8 })
	], ['2026-09-01']);
	expect(result.days[0]).toMatchObject({ count: 2, work: 10, unattributed: 1, overlap: 1, signedGap: 0, overlapping: 1 });
	const geometry = dateSeries(result.series, {
		frame: frame(390, 220), density: 6, valueTicks: 4, padding: 0.2, stacked: true,
		rule: { declined: 'This fixture has no settings comparison record.' },
		reconciliation: result.reconciliation
	});
	expect(geometry?.bars.reduce((sum, bar) => sum + bar.value, 0)).toBe(11);
	expect(geometry?.reconciliation?.marks[0]).toMatchObject({ work: 10, overlap: 1 });
});

test('missing and non-reconciling clocks are counted explicitly and excluded from every comparable mean', () => {
	const result = durationCohort([
		clock(),
		clock({ summarize_ms: null }),
		clock({ item_total_ms: 9 }),
		clock({ analyze_ms: -1, item_total_ms: 8 })
	], ['2026-09-01']);
	expect(result.days[0]).toMatchObject({ recorded: 4, count: 1, missing: 1, inconsistent: 1, invalid: 1, work: 10 });
	expect(result.series.map((series) => series.points[0].value)).toEqual([3, 6, 1, 0]);
});

test('each visual planning clock is read without counting it as a Label call', () => {
	const result = durationCohort([
		clock(),
		clock({ label_kind: 'visual_plan', label_ms: 0, visual_plan_ms: 0 }),
		clock({ label_kind: null, label_ms: 8, visual_plan_ms: null })
	], ['2026-09-01']);
	expect(result.count).toBe(3);
	expect(result.meanMs).toBe(10);
	expect(result.days[0].details.filter(({ timed }) => timed > 0).map(({ label, timed, value }) => [label, timed, value]))
		.toEqual([['Label call', 1, null], ['Summary call', 3, 3], ['Visual planning', 2, null]]);
	const measured = durationCohort([
		clock({ label_kind: 'visual_plan', label_ms: 2, visual_plan_ms: 0 })
	], ['2026-09-01']);
	expect(measured.days[0].details.find(({ cell }) => cell === 'visual_plan_ms')).toMatchObject({ timed: 1, value: 0 });
});

test('recorded zero draws work at zero; an absent day has no mean or marker', () => {
	const result = durationCohort([clock({
		analyze_ms: 0, summarize_ms: 0, faithfulness_ms: 0,
		item_total_ms: 0, label_ms: 0, summary_ms: 0, visual_plan_ms: 0
	})], ['2026-09-01', '2026-09-02']);
	expect(result.meanMs).toBe(0);
	expect(result.reconciliation.work.points.map((point) => point.value)).toEqual([0, null]);
	expect(result.days[1]).toMatchObject({ count: 0, recorded: 0, work: null, overlap: null });
});

test('the mean and cohort contain only the named window, with count weighting across days', () => {
	const result = durationCohort([
		clock(), clock(), clock({ date: '2026-09-02', stage_gap_ms: 3, item_total_ms: 13 }),
		clock({ date: '2026-09-03', stage_gap_ms: 90, item_total_ms: 100 })
	], ['2026-09-01', '2026-09-02']);
	expect(result.count).toBe(3);
	expect(result.recorded).toBe(3);
	expect(result.meanMs).toBe(11);
	expect(() => durationCohort([], ['2026-02-30'])).toThrow(/UTC days/);
	expect(() => durationCohort([], ['2026-09-01', '2026-09-01'])).toThrow(/distinct/);
	expect(() => durationCohort([clock({ date: null })], ['2026-09-01'])).toThrow(/UTC date/);
});
