/** Does Judgement distinguish an absent read, a null reading and a real zero? */
import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { judgeCanaries } from '../src/lib/console/judge-canaries';
import { judgeMetricTrend } from '../src/lib/console/judge-metric-trends';
import {
	DRIFT_STATUS, PROBABILITY_STATUS, SAMPLE_STATUS, judgeCoverage, judgeDayAbsence, judgeStatus, judgeSlices,
	latestJudgeReadings, psiInterpretation, psiNumber, selectedJudgeDate
} from '../src/lib/console/judge-observations';
import { judgeDrawTrialQuery, judgeHistoryQuery, precedingJudgeDraw, reachJudgeHistory } from '../src/lib/console/queries/judgement';
import { createQueryWindow } from '../src/lib/console/queries/window';
import { panelSourceNotes } from '../src/lib/console/source-notes';
import { daysInWindow } from '../src/lib/charts/viewport';
import type { LedgerReach, Row, SliceResult } from '../src/lib/data/ledger';
import { dateSeries } from '../src/lib/charts/d3/dateSeries';
import { frame, MARGIN } from '../src/lib/charts/frame';
import { readoutView } from '../src/lib/charts/readout-view';
import { judgeSliceColumns, judgeSliceEvidence } from '../src/routes/console/judgement/judge-slice-chart';
import { numberFormat } from './support/number-format';
import { backendPython } from './support/backend-python';

test('a missing ledger, an unpublished day, a legacy row and no measurement are different', () => {
	const day = '2026-08-20';
	const reach = { state: 'ok', first: '2026-08-01', through: '2026-08-19', lastRows: null, fault: null } as const;
	expect(judgeDayAbsence(day, 'pending', null)).toContain('Loading');
	expect(judgeDayAbsence(day, { state: 'missing', fault: 'not-packed' }, null)).toBe('Not published yet.');
	expect(judgeDayAbsence(day, { state: 'quiet' }, reach)).toBe('Not published yet.');
	expect(judgeDayAbsence('2026-08-18', { state: 'quiet' }, reach)).toBe('Not recorded.');
	expect(judgeStatus(null, DRIFT_STATUS)).toBe('Not recorded.');
	expect(judgeStatus('no_histogram', DRIFT_STATUS)).toContain('eligible pairs score pool');
	expect(judgeStatus('empty_pool', DRIFT_STATUS)).toContain('eligible score pool was empty');
	expect(judgeStatus('no_reference_fit', PROBABILITY_STATUS)).toContain('No comparable prior fit');
	expect(judgeStatus('no_eligible_pairs', PROBABILITY_STATUS)).toContain('No new agreed pairs');
	expect(judgeStatus('not_filed', SAMPLE_STATUS)).toContain('no verdict batch was filed');
	expect(judgeCoverage({ pairs_drawn: 12, pairs_returned: null }).stack).toBeNull();
	expect(judgeCoverage({ pairs_drawn: 12, pairs_returned: 0, sample_tp: 0, sample_fp: 0, sample_fn: 0, sample_tn: 0 }).stack).toEqual([0, 0, 12]);
});

test('the judge picker reaches a live reading past its compact records and names a gap', async () => {
	const published = '2026-11-27', gap = '2026-11-28', liveDay = '2026-11-29';
	const liveGeneratedAt = '2026-11-30T08:00:00Z';
	const recorded: LedgerReach = { state: 'ok', first: published, through: liveDay, lastRows: null, fault: null };
	const rows = [published, liveDay].map((date) => ({
		date, run_id: '2026-11-30-10', attempt: 2,
		canary_answers: '{"different":["NO","UNCLEAR"]}',
		canary_reasons: '{"different":["Different events.",null]}'
	}));
	const coverage: SliceResult['coverage'] = {
		served: [{ from: published, to: published, source: 'staged' }, { from: liveDay, to: liveDay, source: 'live' }],
		issues: [{ from: gap, to: gap, source: 'live', reason: 'day-unlisted' }],
		liveGeneratedAt
	};
	const queries = createQueryWindow({
		reach: async () => recorded,
		rows: async (_ledger, { from, to }) => ({
			state: 'ok', first: from, through: liveDay, lostDays: [], setAside: {},
			rows: rows.filter(({ date }) => date >= from && date <= to), coverage
		})
	});

	const { reach, range } = await reachJudgeHistory(7, queries.routeReach);
	expect(range).toEqual({ from: published, to: liveDay, days: 3, asked: 7 });
	if (range === null) throw new Error('Expected the eligible threshold-history dates.');
	const answer = await queries.sliceOnce(judgeHistoryQuery, range);
	const calendar = daysInWindow({ start: range.from, end: range.to });
	const readings = latestJudgeReadings(answer.rows);
	expect(judgeHistoryQuery.columns).toContain('canary_reasons');
	expect(judgeCanaries(readings.get(liveDay)!.cells).items[0]).toMatchObject({
		originalReason: 'Different events.', reversedReason: null
	});
	expect(selectedJudgeDate(calendar, null, readings)).toBe(liveDay);
	expect(selectedJudgeDate(calendar, published, readings)).toBe(published);
	const narrow = (await reachJudgeHistory(1, queries.routeReach)).range;
	expect(narrow).toEqual({ from: liveDay, to: liveDay, days: 1, asked: 1 });
	if (narrow === null) throw new Error('Expected the newest eligible digest.');
	expect(selectedJudgeDate(daysInWindow({ start: narrow.from, end: narrow.to }), published, readings)).toBe(liveDay);
	const comparison = precedingJudgeDraw(liveDay);
	expect(comparison).toEqual({ from: gap, to: gap, days: 1, asked: 1 });
	expect((await queries.sliceOnce(judgeDrawTrialQuery, comparison)).rows).toEqual([]);
	expect(precedingJudgeDraw('2026-12-01').from).toBe('2026-11-30');
	expect(selectedJudgeDate([], published, readings)).toBeNull();
	expect(judgeDayAbsence(gap, answer, reach)).toBe('Did not arrive.');
	expect(panelSourceNotes(judgeHistoryQuery.ledger, answer, range)).toEqual([
		{ source: 'staged', label: judgeHistoryQuery.ledger, from: published, to: published },
		{ source: 'live', label: judgeHistoryQuery.ledger, from: liveDay, to: liveDay, snapshot: liveGeneratedAt }
	]);
});

test('sampled ranges keep exact drawn totals and binary denominators, while a gap has no stack', () => {
	const slices = judgeSlices(JSON.stringify({ slices: [
		{ bucket: 'lower_thin', available: 9, low: 0.7, high: 0.8, drawn: 8, yes: 2, no: 3, unclear: 1, split: 1, refused: 0 },
		{ bucket: 'upper_thin', available: 4, low: 0.9, high: 0.92, drawn: 4, yes: 0, no: 0, unclear: 0, split: 0, refused: 0 }
	] }))!;
	const { ranges, readout } = judgeSliceEvidence(slices, numberFormat);
	const plot = judgeSliceColumns(ranges, frame(900, 220), 6, numberFormat)!;
	expect(plot.axis.domain[0]).toBe(0);
	expect(readout.columns).toEqual(['0.7 to 0.8', '0.8 to 0.9', '0.9 to 0.92']);
	expect(plot.columns.map(({ top, total, segments }) => [top, total, segments.length])).toEqual([
		[plot.axis.scale(8), '8', 4], [plot.axis.scale(0), null, 0], [plot.axis.scale(4), '4', 1]
	]);
	const facts = (index: number) => readoutView(readout, index)?.entries.map(({ label, value }) => [label, value]);
	expect(facts(0)).toEqual([
		['Drawn', '8'], ['Agreed YES', '2'], ['Agreed NO', '3'], ['Other returned', '2'],
		['Did not return', '1'], ['YES of agreed', '2 of 5 (40%)']
	]);
	expect(facts(1)).toEqual([['Not drawn', '']]);
	expect(facts(2)).toContainEqual(['Did not return', '4']);
	expect(facts(2)).toContainEqual(['YES of agreed', 'No agreed YES or NO']);
	expect(judgeSliceColumns(ranges, frame(170, 220, MARGIN, { fontSize: 16, leading: 20, tracking: 0 }), 6, numberFormat)).toBeNull();
});

test('both configured PSI guides are Moderate, near-boundary labels preserve the side, and calendar gaps break the line', () => {
	const low = 0.1, high = 0.25;
	expect([0, 0.09999, low, high, 0.25001].map((value) => psiInterpretation(value, low, high))).toEqual([
		'No significant drift', 'No significant drift',
		'Moderate drift (investigation needed)', 'Moderate drift (investigation needed)',
		'Significant drift (retrain or re-calibrate)'
	]);
	for (const value of [0.099999, 0.100001, 0.249999, 0.250001]) {
		expect(psiNumber(value, low, high, numberFormat)).toBe(String(value));
	}
	const plot = dateSeries([{ label: 'PSI', token: '--chart-measure', points: [
		{ date: '2026-08-17', value: null }, { date: '2026-08-18', value: 0 },
		{ date: '2026-08-19', value: null }, { date: '2026-08-20', value: 0.7 }
	] }], {
		frame: frame(360, 210, MARGIN), density: 4, valueTicks: 4, padding: 0.25, number_format: numberFormat,
		rule: { declined: 'Incoming scores do not compare summary settings.' },
		rules: [{ at: low, label: 'lower guide' }, { at: high, label: 'upper guide' }]
	})!;
	expect(plot.axis.domain[0]).toBe(0);
	expect(plot.lines[0].points.map(({ date, alone }) => [date, alone])).toEqual([
		['2026-08-18', true], ['2026-08-20', true]
	]);
	expect(plot.lines[0].points[1].y).toBeLessThan(plot.rules[1].y);
});

test('cutoff trends take the newest Council run and attempt without recycling a lost sample', () => {
	const days = ['2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29'];
	const earlier = { run_id: '2026-11-30-10', date: days[0], attempt: 1 };
	const newest = { run_id: '2026-11-30-20', date: days[2] };
	const measured = {
		sample_status: 'measured', evaluated_cutoff: 0.85,
		sample_tp: 3, sample_fp: 1, sample_fn: 1, sample_tn: 5,
		sample_precision: 0.75, sample_recall: 0.75, sample_average_precision: 0.625, cutoff_brier_score: 0.2
	};
	const readings = latestJudgeReadings([
		{ ...earlier, ...measured },
		{ ...newest, ...measured, attempt: 1 },
		{ ...newest, ...measured, attempt: 2, evaluated_cutoff: 0.92,
			sample_fp: 0, sample_fn: 0, sample_precision: 1, sample_recall: 1, sample_average_precision: 1, cutoff_brier_score: 0 },
		{ ...newest, ...measured, date: days[3], attempt: 3 },
		{ run_id: '2026-11-30-30', date: days[3], attempt: 1, sample_status: 'not_filed' }
	]);
	const trend = judgeMetricTrend('judge-cutoff-trend', days, readings);
	expect(trend.plots[0].series.map(({ label, points }) => [label, points.map(({ value }) => value)])).toEqual([
		['Precision', [75, null, 100, null]],
		['Recall', [75, null, 100, null]],
		['Average precision', [62.5, null, 100, null]],
		['Hard-decision Brier', [20, null, 0, null]]
	]);
	expect(trend.days[2]).toMatchObject({ cutoff: 0.92, pairs: 8 });
	expect(trend.days[3].reason).toContain('no verdict batch');
});

test('prior-fit trends leave unavailable calibration blank and keep measured zero and new-pair support', () => {
	const days = ['2026-11-27', '2026-11-28', '2026-11-29'];
	const [noFit, noPairs, measured] = days.map((date) => ({ date, run_id: '2026-11-30-20', attempt: 1 }));
	const evidence = { source_date: '2026-11-26', source_run_id: '2026-11-27-1', bins: 10 };
	const trend = judgeMetricTrend('judge-calibration-trend', days, latestJudgeReadings([
		{ ...noFit, judge_probability_status: 'no_reference_fit' },
		{ ...noPairs, judge_probability_status: 'no_eligible_pairs',
			judge_probability_evidence: JSON.stringify({ ...evidence, pairs: 0, yes: 0 }) },
		{ ...measured, judge_probability_status: 'measured', judge_probability_brier_score: 0,
			judge_probability_baseline_brier_score: 0.25, judge_probability_ece: 0,
			judge_probability_evidence: JSON.stringify({ ...evidence, pairs: 4, yes: 2 }) }
	]));
	expect(trend.plots.map(({ series }) => series.map(({ points }) => points.map(({ value }) => value)))).toEqual([
		[[null, null, 0], [null, null, 0.25]],
		[[null, null, 0]]
	]);
	expect(trend.days[0]).toMatchObject({ pairs: null, reason: expect.stringContaining('No comparable prior fit') });
	expect(trend.days[1]).toMatchObject({ pairs: 0, reason: expect.stringContaining('No new agreed pairs') });
	expect(trend.days[2]).toMatchObject({ pairs: 4, reason: null });
});

test('each saved pair counts once, with reversal, invalid reply and no reply distinct from an agreed answer', () => {
	const cells = {
		canary_expectations: '{"a":"YES","b":"YES","c":"NO","d":"UNCLEAR","e":"NO"}',
		canary_answers: '{"a":["YES","YES"],"b":["NO","NO"],"c":["YES","NO"],"d":[null,"YES"],"extra":["YES","YES"]}',
		canary_kappa_pairs: 2
	};
	const result = judgeCanaries(cells);
	expect(result.items.map(({ outcome }) => outcome)).toEqual(['Matched', 'Differed', 'Changed on reversal', 'Invalid', 'Missing']);
	expect(result.groups.YES).toMatchObject({ matched: 1, expected: 2, counts: { YES: 1, NO: 1 } });
	expect(result.groups.NO).toMatchObject({ matched: 0, expected: 2, counts: { NO: 0, changed: 1, missing: 1 } });
	expect(result.groups.UNCLEAR).toMatchObject({ matched: 0, expected: 1, counts: { invalid: 1 } });
	const legacy = judgeCanaries({ canary_answers: cells.canary_answers });
	expect(legacy.keyState).toBe('absent');
	expect(legacy.groups.YES.expected).toBe(0);
	expect(legacy.items[0]).toMatchObject({ expected: null, original: 'YES', reversed: 'YES', outcome: 'Not graded' });
	expect(judgeCanaries({ ...cells, canary_expectations: '{"a":"MAYBE"}' }).keyState).toBe('invalid');
});

test('canary notes tolerate absent and empty cells and preserve valid siblings beside malformed notes', () => {
	const cells = { canary_answers: '{"a":["NO","UNCLEAR"],"b":["YES",null],"c":["NO","NO"]}' };
	const notes: Row[] = [{}, { canary_reasons: null }, { canary_reasons: '' }, { canary_reasons: '{}' },
		{ canary_reasons: 'not json' }, { canary_reasons: '[]' }];
	for (const held of notes) {
		const result = judgeCanaries({ ...cells, ...held });
		expect(result.items.map(({ originalReason, reversedReason }) => [originalReason, reversedReason]))
			.toEqual([[null, null], [null, null], [null, null]]);
		expect(result.items[0].band).toBe('changed');
	}
	const result = judgeCanaries({ ...cells, canary_reasons: JSON.stringify({
		a: [{ instruction: 'not text' }, 'Too little detail.'],
		b: ['Not eligible for YES.', 'Not eligible without a verdict.'],
		c: ['Wrong tuple length.'],
		extra: ['Never displayed.', null]
	}) });
	expect(result.items.map(({ originalReason, reversedReason }) => [originalReason, reversedReason]))
		.toEqual([[null, 'Too little detail.'], [null, null], [null, null]]);
});

test('the canary note reader matches the native reason text contract', () => {
	const candidates = [null, '', 'Different events.', ' ', '<b>literal</b> https://example.test/',
		'~'.repeat(1024), '~'.repeat(1025), 'line\nbreak', '\u001f', '\u007f', '\u00e9', 42];
	const repo = resolve('..');
	const accepted: boolean[] = JSON.parse(execFileSync(backendPython(repo), ['-c', [
		'import json, sys',
		'from pydantic import TypeAdapter, ValidationError',
		'from idhazh.contracts.story_similarity_reasons import ReasonText',
		'adapter = TypeAdapter(ReasonText)',
		'results = []',
		'for value in json.load(sys.stdin):',
		'    try:',
		'        adapter.validate_python(value)',
		'        results.append(True)',
		'    except ValidationError:',
		'        results.append(False)',
		'print(json.dumps(results))'
	].join('\n')], { cwd: repo, env: { ...process.env, PYTHONPATH: resolve(repo, 'backend') },
		input: JSON.stringify(candidates), encoding: 'utf8' }));
	for (const [index, reason] of candidates.entries()) {
		const result = judgeCanaries({
			canary_answers: '{"different":["NO","UNCLEAR"]}',
			canary_reasons: JSON.stringify({ different: [reason, reason] })
		}).items[0];
		expect([result.originalReason, result.reversedReason]).toEqual(
			accepted[index] ? [reason, reason] : [null, null]
		);
	}
});
