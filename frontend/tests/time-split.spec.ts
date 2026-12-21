/** Authored clocks test the actual native cohort, additive stages and non-additive calls. */
import { expect, test } from '@playwright/test';
import { nativeTimeSplit, timeSplitReadout } from '../src/lib/console/pipelines/item-time-split';
import { dateSeries, numberFormat } from './support/number-format';
import { frame } from '../src/lib/charts/frame';
import { telemetryRow, type TelemetryRow } from './support/telemetry-row';

function fullyTimed(over: Partial<TelemetryRow> = {}) {
	return { ...telemetryRow({
		date: '2026-09-14', fetch_ms: 100, extract_ms: 20, summarize_ms: 600,
		label_kind: 'label', label_ms: 150, summary_ms: 430, visual_plan_ms: 60, faithfulness_ms: 30,
		item_total_ms: 800, stage_gap_ms: 50, ...over
	}), visual_plan_ms_is_estimate: true };
}
const calendar = ['2026-09-14'];
const options = {
	frame: frame(760, 220), density: 6, valueTicks: 5, padding: 0.2,
	rule: { changes: [], note: null }, stacked: true
};
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

test('one item adds summarize once and conserves its whole clock', () => {
	const split = nativeTimeSplit([fullyTimed()], calendar);
	expect(split.series.map((one) => [one.label, one.points[0].value])).toEqual([
		['Fetch', 100], ['Extract', 20], ['Analyze', 0], ['Summarize', 600], ['Checking', 30], ['Unattributed duration', 50]
	]);
	expect(sum(split.series.map((one) => one.points[0].value!))).toBe(800);
	expect(split.days[0].work).toBe(800);
	expect(split.days[0].details.filter(({ timed }) => timed > 0).map((detail) => detail.value)).toEqual([150, 430, 60]);
});

test('a run with no per-call split keeps all its model time and leaves calls unknown', () => {
	const split = nativeTimeSplit([fullyTimed({ label_ms: null, summary_ms: null, visual_plan_ms: null })], calendar);
	expect(split.count).toBe(1);
	expect(split.series[3].points[0].value).toBe(600);
	expect(split.days[0].details.every(({ timed, value }) => timed === 0 && value === null)).toBe(true);
	expect(sum(split.series.map((one) => one.points[0].value!))).toBe(800);
});

test('a negative gap retains stage time and is deducted explicitly as overlap', () => {
	const split = nativeTimeSplit([fullyTimed({ item_total_ms: 700, stage_gap_ms: -50 })], calendar);
	expect(split.days[0].signedGap).toBe(-50);
	expect(split.days[0].unattributed).toBe(0);
	expect(split.days[0].overlap).toBe(50);
	expect(sum(split.series.map((one) => one.points[0].value!)) - split.days[0].overlap!).toBe(700);
	const geometry = dateSeries(split.series, { ...options, reconciliation: split.reconciliation })!;
	expect(geometry.reconciliation?.marks[0]).toMatchObject({ date: calendar[0], work: 700, overlap: 50, top: geometry.axis.scale(750) });
});

test('a day is the mean item, and its stages still reconcile with the mean clock', () => {
	const split = nativeTimeSplit([fullyTimed(), fullyTimed({
		item_id: 'ai-02', fetch_ms: 300, extract_ms: 40, summarize_ms: 1200,
		label_ms: 200, summary_ms: 900, visual_plan_ms: 100, faithfulness_ms: 60,
		item_total_ms: 1700, stage_gap_ms: 100
	})], calendar);
	expect(split.days).toHaveLength(1);
	expect(split.count).toBe(2);
	expect(split.days[0].work).toBe(1250);
	expect(sum(split.series.map((one) => one.points[0].value!))).toBeCloseTo(1250, 6);
	expect(split.series[0].points[0].value).toBe(200);
});

test('a row nothing timed is recorded but excluded from the comparable mean', () => {
	const split = nativeTimeSplit([fullyTimed(), { date: calendar[0] }], calendar);
	expect(split.recorded).toBe(2);
	expect(split.count).toBe(1);
	expect(split.days[0].missing).toBe(1);
	expect(split.meanMs).toBe(800);
});

test('an unmeasured calendar day remains unknown, not a measured zero', () => {
	const days = ['2026-09-13', ...calendar, '2026-09-15'];
	const split = nativeTimeSplit([fullyTimed()], days);
	expect(split.days.map((day) => day.date)).toEqual(days);
	expect(split.days.map((day) => day.count)).toEqual([0, 1, 0]);
	expect(split.series.map((one) => one.points[0].value)).toEqual([null, null, null, null, null, null]);
	const geometry = dateSeries(split.series, { ...options, reconciliation: split.reconciliation })!;
	expect(geometry.bars.every((bar) => bar.date === calendar[0])).toBe(true);
	expect(dateSeries(nativeTimeSplit([], days).series, options)).toBeNull();
});

test('the actual native stack contains only additive stages and reconciles with work', () => {
	const split = nativeTimeSplit([fullyTimed({ analyze_ms: 40, item_total_ms: 840 })], calendar);
	const geometry = dateSeries(split.series, { ...options, reconciliation: split.reconciliation })!;
	expect(geometry.bars.map((bar) => bar.label)).toEqual(split.series.map((one) => one.label));
	expect(sum(geometry.bars.map((bar) => bar.value))).toBe(840);
	expect(geometry.reconciliation?.marks[0]).toMatchObject({ work: 840, overlap: 0, top: geometry.axis.scale(840) });
});

test('the readout names every stage, calls as detail, and the complete-clock divisor', () => {
	const strip = timeSplitReadout(nativeTimeSplit([fullyTimed()], calendar), numberFormat);
	expect(strip.columns).toEqual(calendar);
	expect(strip.series.map((one) => one.label)).toEqual([
		'Fetch', 'Extract', 'Analyze', 'Summarize', 'Checking', 'Unattributed duration',
		'Work', 'Overlap', 'Parked wait', 'Recorded elapsed', 'Label call', 'Summary call', 'Visual planning (estimated)', 'Complete clocks'
	]);
	expect(strip.series.map((one) => one.values[0])).toEqual([
		'0.1 s', '0.02 s', '0 s', '0.6 s', '0.03 s', '0.05 s', '0.8 s', '0 s',
		'Not measured (0 of 1)', 'Not measured (0 of 1)', '0.15 s', '0.43 s', '0.06 s', '1 of 1'
	]);
});

test('a day without a complete clock prints unknown durations and a zero complete-clock count', () => {
	const strip = timeSplitReadout(nativeTimeSplit([fullyTimed()], ['2026-09-13', ...calendar]), numberFormat);
	expect(strip.notMeasured).toBe('Not measured for the complete cohort');
	expect(strip.series.filter((one) => one.label !== 'Complete clocks').every((one) => one.values[0] === null)).toBe(true);
	expect(strip.series.find((one) => one.label === 'Complete clocks')?.values).toEqual(['0 of 0', '1 of 1']);
	expect(strip.series[0].values[1]).toBe('0.1 s');
});

test('a fully timed zero remains measured and does not disappear into the missing cohort', () => {
	const split = nativeTimeSplit([fullyTimed({
		fetch_ms: 0, extract_ms: 0, summarize_ms: 0, faithfulness_ms: 0, item_total_ms: 0, stage_gap_ms: 0
	})], calendar);
	expect(split.count).toBe(1);
	expect(split.meanMs).toBe(0);
	expect(split.series.map((one) => one.points[0].value)).toEqual([0, 0, 0, 0, 0, 0]);
});

test('daily wait and elapsed keep independent denominators and mark zero without a work stack', () => {
	const [date, next, later, absent] = ['2026-09-14', '2026-09-15', '2026-09-16', '2026-09-17'];
	const split = nativeTimeSplit([
		fullyTimed({ queue_wait_ms: 5000 }),
		{ date, queue_wait_ms: 0, item_started_at: `${date}T00:00:00Z`, item_ended_at: `${date}T00:00:09Z` },
		{ date, queue_wait_ms: -1, item_started_at: `${date}T00:00:02Z`, item_ended_at: `${date}T00:00:01Z` },
		{ date, item_started_at: '2026-02-31T00:00:00Z', item_ended_at: `${date}T00:00:02Z` },
		{ date: next, queue_wait_ms: 0, item_started_at: `${next}T00:00:01Z`, item_ended_at: `${next}T00:00:01.000Z` },
		{ date: later, queue_wait_ms: 1000, item_started_at: `${later}T00:00:00Z`, item_ended_at: `${later}T00:00:02Z` }
	], [date, next, later, absent]);
	const geometry = dateSeries(split.series, { ...options, reconciliation: split.reconciliation })!;
	const work = geometry.reconciliation?.marks[0];
	const [wait, elapsed] = geometry.lines;
	expect(geometry.bars.every((bar) => bar.date === date)).toBe(true);
	expect(work).toMatchObject({ work: 800, y: geometry.axis.scale(800) });
	expect(wait.points).toMatchObject([{ date, value: 2500, x: geometry.columns[0], y: geometry.axis.scale(2500) }, { date: next, value: 0, y: geometry.frame.bottom }, { date: later, value: 1000 }]);
	expect(elapsed.points).toMatchObject([{ date, value: 9000, x: geometry.columns[0], y: geometry.axis.scale(9000) }, { date: next, value: 0, y: geometry.frame.bottom }, { date: later, value: 2000 }]);
	expect(wait.path.match(/[MCL]/g)).toEqual(['M', 'C', 'C']);
	expect(elapsed.path.match(/[MCL]/g)).toEqual(['M', 'C', 'C']);
	expect(geometry.axis.domain[1]).toBeGreaterThanOrEqual(9000);
	const strip = timeSplitReadout(split, numberFormat);
	expect(strip.series.find((row) => row.label === 'Parked wait')?.values).toEqual(['2.5 s (2 of 4)', '0 s (1 of 1)', '1 s (1 of 1)', null]);
	expect(strip.series.find((row) => row.label === 'Recorded elapsed')?.values).toEqual(['9 s (1 of 4)', '0 s (1 of 1)', '2 s (1 of 1)', null]);
	const onlyWait = nativeTimeSplit([{ date, queue_wait_ms: 0 }], [date]);
	expect(dateSeries(onlyWait.series, { ...options, reconciliation: onlyWait.reconciliation })?.lines[0].points)
		.toMatchObject([{ date, value: 0 }]);
});
