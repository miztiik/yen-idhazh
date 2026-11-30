/** Does Judgement distinguish an absent read, a null reading and a real zero? */
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { renderConfigured as render } from './support/server-render';
import { serverCompiler, type Rewrite } from './support/server-render';
import { judgeNothings, type Nothing, type PanelReading } from './support/panel-gates';
import { judgeCanaries } from '../src/lib/console/judge-canaries';
import { judgeMetricTrend } from '../src/lib/console/judge-metric-trends';
import {
	DRIFT_STATUS, PROBABILITY_STATUS, SAMPLE_STATUS, judgeCoverage, judgeDayAbsence, judgeStatus, judgeSlices,
	latestJudgeReadings, psiInterpretation, psiNumber, selectedJudgeDate
} from '../src/lib/console/judge-observations';
import { judgeHistoryQuery, reachJudgeHistory } from '../src/lib/console/queries/judgement';
import { createQueryWindow } from '../src/lib/console/queries/window';
import { panelSourceNotes } from '../src/lib/console/source-notes';
import { daysInWindow, windowFromDates } from '../src/lib/charts/viewport';
import type { LedgerReach, SliceResult } from '../src/lib/data/ledger';
import { dateSeries } from '../src/lib/charts/d3/dateSeries';
import { frame, MARGIN } from '../src/lib/charts/frame';
import { readoutView } from '../src/lib/charts/readout-view';
import { judgeSliceColumns, judgeSliceEvidence } from '../src/routes/console/judgement/judge-slice-chart';
import { numberFormat } from './support/number-format';

const FRONTEND = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PANELS = [
	['merged-stories', 'MergedStoriesPanel'],
	['holdout-margin', 'HoldoutMargin']
] as const;

function words(html: string): string {
	return html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]*>/g, ' ')
		.replace(/&(?:#39|apos);/g, "'").replace(/&quot;/g, '"')
		.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
		.replace(/\s+/g, ' ').trim();
}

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

test('the judge picker reaches a live digest past published grouping and keeps a gap distinct from silence', async () => {
	const published = '2026-11-27', gap = '2026-11-28', liveDay = '2026-11-29';
	const liveGeneratedAt = '2026-11-30T08:00:00Z';
	const packed: LedgerReach = { state: 'ok', first: published, through: published, lastRows: null, fault: null };
	const rows = [published, liveDay].map((date) => ({ date, run_id: '2026-11-30-10', attempt: 2 }));
	const coverage: SliceResult['coverage'] = {
		served: [{ from: published, to: published, source: 'staged' }, { from: liveDay, to: liveDay, source: 'live' }],
		issues: [{ from: gap, to: gap, source: 'live', reason: 'day-unlisted' }],
		liveGeneratedAt
	};
	const queries = createQueryWindow({
		reach: async (_ledger, live) => live ? { ...packed, through: liveDay } : packed,
		rows: async (_ledger, { from, to }, live) => ({
			state: 'ok', first: from, through: live ? liveDay : published, lostDays: [], setAside: {},
			rows: (live ? rows : rows.slice(0, 1)).filter(({ date }) => date >= from && date <= to),
			...(live && { coverage })
		})
	});

	const grouping = windowFromDates([published], 7);
	const { reach, range } = await reachJudgeHistory(7, queries.routeReach);
	expect(grouping).toEqual({ start: published, end: published });
	expect(range).toEqual({ from: published, to: liveDay, days: 3, asked: 7 });
	if (range === null) throw new Error('Expected the eligible threshold-history dates.');
	const answer = await queries.sliceOnce(judgeHistoryQuery, range);
	const calendar = daysInWindow({ start: range.from, end: range.to });
	const readings = latestJudgeReadings(answer.rows);
	expect(selectedJudgeDate(calendar, null, readings)).toBe(liveDay);
	expect(selectedJudgeDate(calendar, published, readings)).toBe(published);
	const narrow = (await reachJudgeHistory(1, queries.routeReach)).range;
	expect(narrow).toEqual({ from: liveDay, to: liveDay, days: 1, asked: 1 });
	if (narrow === null) throw new Error('Expected the newest eligible digest.');
	expect(selectedJudgeDate(daysInWindow({ start: narrow.from, end: narrow.to }), published, readings)).toBe(liveDay);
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

for (const [id, name] of PANELS) {
	test(`${id}: empty and absent real inputs say different things`, async ({}, testInfo) => {
		const compiled = serverCompiler(testInfo.outputPath('components'));
		const lib = (file: string) => pathToFileURL(join(FRONTEND, 'src', 'lib', file)).href;
		const rewrite: Rewrite[] = [
			'charts/frame', 'charts/readout', 'charts/viewport',
			'charts/series', 'console/merged-stories',
			'console/span-words', 'console/holdout', 'format'
		].map((file) => [`$lib/${file}`, lib(`${file}.ts`)] as const);
		for (const child of ['Panel', 'ChartReadout', 'WindowCoverage']) {
			const module = await compiled(`src/lib/components/${child}.svelte`, child, [
				...rewrite, ['../charts/readout', lib('charts/readout.ts')]
			]);
			rewrite.push([`$lib/components/${child}.svelte`, pathToFileURL(module).href]);
		}
		const module = await compiled(`src/routes/console/judgement/${name}.svelte`, name, rewrite);
		const component = (await import(pathToFileURL(module).href)).default;
		const appearance = JSON.parse(readFileSync(join(FRONTEND, '..', 'config', 'appearance.json'), 'utf8'));
		const similarity = JSON.parse(readFileSync(join(FRONTEND, '..', 'config', 'idhazh.json'), 'utf8')).assemble.same_story;
		const axis = JSON.parse(readFileSync(join(FRONTEND, '..', 'config', 'console', 'judgement.json'), 'utf8')).knobs;
		const common = {
			viewport: { start: '2030-06-01', end: '2030-06-30' },
			height: appearance.console.chart_height, width: appearance.console.chart_width,
			tickDensity: appearance.chart.tick_density, readoutMaxShare: appearance.chart.readout_max_share
		};
		const marks = {
			line: similarity.floor_min, axisBelow: axis.holdout_axis_below_line, axisAbove: axis.holdout_axis_above_line,
			skipped: [], marked: 0, weights: { cosineWeight: similarity.cosine_weight ?? 1 }
		};
		const inputs: Record<string, { empty: Record<string, unknown>; absent: Record<string, unknown> }> = {
			'merged-stories': { empty: { days: [] }, absent: { days: null } },
			'holdout-margin': {
				empty: { ...marks, marks: [], agreedScores: [] },
				absent: { ...marks, marks: null, agreedScores: null }
			}
		};
		const html = (input: Record<string, unknown>) => render(component, { props: { ...common, ...input } }).body;
		const empty = html(inputs[id].empty);
		const absent = html(inputs[id].absent);
		expect(empty).toContain(`data-console-panel-id="${id}"`);
		expect(absent).toContain('data-empty="missing"');
		expect(absent).not.toContain('data-chart-type=');
		expect(words(empty)).not.toBe(words(absent));
		expect(words(absent)).toContain('unavailable');
		for (const markup of [empty, absent]) {
			expect(markup).toContain('data-panel-question=');
			expect(markup).toContain('data-model-rule="no"');
			expect(markup).toContain(`data-model-rule-name="${id}"`);
			expect(markup.match(/data-comparison=/g)).toHaveLength(1);
			expect(markup).toMatch(/data-comparison="[^"]+ against [^"]+"/);
			expect(markup).toMatch(/data-readout-(?:none|records|columns)=/);
		}
		// Gate 8 reads words and placeholder treatment only; SSR has no rendered ground.
		const reading = (markup: string): PanelReading => ({
			id, nothing: { words: words(markup), ground: null }
		} as PanelReading);
		const readings = { quiet: reading(empty), missing: reading(absent) } as Record<Nothing, PanelReading>;
		expect(judgeNothings(id, readings, ['quiet', 'missing']).pass).toBe(true);
		expect(empty.match(/data-lede(?:\s|=|>)/g)).toHaveLength(1);
		expect(absent.match(/data-lede(?:\s|=|>)/g)).toHaveLength(1);
	});
}
