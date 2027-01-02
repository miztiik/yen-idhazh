import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { frame } from '../src/lib/charts/frame';
import { DRAW_DENSITY_UNIT, drawSliceDistribution } from '../src/lib/charts/d3/drawSliceDistribution';
import { scoreIntervals } from '../src/lib/charts/d3/scoreIntervals';
import { precisionRecall } from '../src/lib/charts/d3/precisionRecall';
import { judgeCutoffSweep, judgeZoneMatrix } from '../src/lib/console/judge-cutoff-evidence';
import { drawCoverageByOutcome, drawOf, sliceParts } from '../src/lib/console/judge-draw';
import { judgeCanaryDays } from '../src/lib/console/judge-canaries';
import { exactJudgeDay, latestJudgeReadings } from '../src/lib/console/judge-observations';
import { countBandOutcomes, judgeEntropy, judgePairDays, judgeScoreBands } from '../src/lib/console/judge-pair-evidence';
import { judgeCutoffTrialQuery, judgeDrawTrialQuery, judgePairTrialQuery } from '../src/lib/console/queries/judgement';
import { createQueryWindow } from '../src/lib/console/queries/window';
import { judgeObservationRules } from '../src/lib/console/route-console';
import type { Row } from '../src/lib/data/slice-shapes';
import { judgeCanaryTimeline } from '../src/routes/console/judgement/judge-canary-timeline';
import { numberFormat } from './support/number-format';
import { renderConfigured, serverCompiler, type Rewrite } from './support/server-render';

const now = { date: '2026-11-21', run_id: '2026-11-22-101', attempt: 2 };
const prior = { date: '2026-11-20', run_id: '2026-11-21-99', attempt: 1 };
const noReturns = { yes: 0, no: 0, unclear: 0, split: 0, refused: 0 };

function pair(pair_key: string, similarity_score: number, verdict: string | null, verdict_swapped = verdict): Row {
	return { ...now, pair_key, similarity_score, verdict, verdict_swapped, lower_threshold_in_force: 0.7, upper_threshold_in_force: 0.93 };
}

test('draws exact intervals and proportions without confusing a new bound with the one used', () => {
	const { slices, bounds, decided } = drawOf({
		...now, sample_status: 'measured', pairs_drawn: 10, pairs_returned: 8,
		lower_threshold_before: 0.7, upper_threshold_before: 0.93, lower_threshold_after: 0.68, upper_threshold_after: 0.93,
		slice_outcomes: JSON.stringify({ slices: [
			{ ...noReturns, bucket: 'middle_coarse', available: 12, low: 0.84, high: 0.87, drawn: 10, yes: 5, no: 2, split: 1 }
		] })
	});
	expect(slices).toHaveLength(1);
	expect(sliceParts(slices![0])).toEqual({ yes: 5, no: 2, split: 1, missing: 2, unclear: 0, refused: 0 });
	const box = frame(440, 220);
	const drawing = scoreIntervals([
		{ date: '2026-11-19', used: [null, null], decided: [], slices: [] },
		{ date: prior.date, used: [0.7, 0.93], decided: [], slices: [] },
		{ date: now.date, used: [bounds!.lower, bounds!.upper], decided: [decided!.lower, decided!.upper],
			slices: [{ low: -1, high: 0.7, parts: [0, 4, 0, 0] }, { low: 0.84, high: 0.87, parts: [5, 2, 1, 2] }] }
	], box, -1, 1, 4, { focus: 0.68, share: 0.2 })!;
	const [tail, mark] = drawing.columns[2].marks;
	const widths = mark.segments.map(({ start, end }) => end - start);
	const drawnWidth = (slice: typeof mark) => slice.segments.at(-1)!.end - slice.segments[0].start;
	expect(widths[0] / drawnWidth(mark)).toBeCloseTo(0.5);
	// Width follows pairs per score, so the densest interval fills its column and a sparse wide one stays visible.
	expect(drawnWidth(mark)).toBeCloseTo(drawing.pitch * 0.8);
	expect(drawnWidth(tail)).toBeCloseTo(2);
	expect(mark.y1).toBe(drawing.axis.scale(0.87));
	expect(tail.y0).toBe(box.bottom);
	expect(tail.y1).toBeCloseTo(drawing.axis.scale(0.7));
	expect(drawing.axis.scale(0.68)).toBeCloseTo(box.bottom - 0.2 * box.innerHeight);
	expect(drawing.axis.scale(1)).toBe(box.top);
	expect(drawing.columns[0].marks).toEqual([]);
	expect(drawing.guides[0].at(-1)).toMatchObject({ y: drawing.axis.scale(0.7), decision: drawing.axis.scale(0.68) });
});

test('the draw keeps the lower tail and equal-count slices have equal area on one side of the break', () => {
	const slices = [
		{ bucket: 'fully_dissimilar', low: -1, high: 0.67 },
		{ bucket: 'lower_thin', low: 0.67, high: 0.7 },
		{ bucket: 'lower_thin', low: 0.7, high: 0.73 },
		{ bucket: 'middle_coarse', low: 0.73, high: 0.907 },
		{ bucket: 'upper_thin', low: 0.907, high: 0.967 },
		{ bucket: 'fully_similar', low: 0.967, high: 1 }
	];
	const declaration = {
		...now, version: '2026-11-29', merge_floor: 0.937, lower_anchor: 0.7,
		lower_threshold: 0.704, pair_budget: 10, half_width: 0.03, slices
	};
	const counts = [1, 0, 3, 3, 2, 1];
	const recorded = {
		...now, pairs_drawn: 10, pairs_returned: 0, sample_status: 'measured',
		lower_threshold_before: 0.704, upper_threshold_before: 0.93,
		lower_threshold_after: 0.704, upper_threshold_after: 0.934,
		slice_outcomes: JSON.stringify({ slices: slices.flatMap((slice, index) => counts[index] > 0
			? [{ ...slice, ...noReturns, available: 50, drawn: counts[index] }] : []) })
	};
	const saved = drawOf({ ...recorded, draw_sampling: JSON.stringify(declaration) });
	const box = frame(640, 220);
	const assemblyFloor = 0.85;
	const tailShare = 0.14;
	const plot = drawSliceDistribution(saved, declaration.merge_floor, box, 6, numberFormat, tailShare)!;
	expect(saved.bounds).toEqual({ lower: 0.704, upper: 0.937 });
	expect(saved.learned?.upper).toBe(0.93);
	expect(saved.decided?.upper).toBe(0.934);
	expect(plot.bands.map(({ count }) => count)).toEqual([1, 3, 3, 2, 1]);
	expect(plot.guides).toMatchObject([
		{ edge: 'lower', label: 'Lower sampling center', value: 0.7 },
		{ edge: 'floor', label: 'Current Assembly merge floor', value: 0.937 }
	]);
	const moved = drawSliceDistribution(saved, assemblyFloor, box, 6, numberFormat, tailShare)!;
	expect(moved.bars).toEqual(plot.bars);
	expect(moved.guides.slice(1)).toMatchObject([
		{ edge: 'upper', label: 'Saved upper sampling center', value: 0.937, at: plot.guides[1].at },
		{ edge: 'floor', label: 'Current Assembly merge floor', value: assemblyFloor }
	]);
	const [tail, empty, narrow, coarse] = plot.bars;
	expect(tail).toMatchObject({ low: -1, high: 0.67, count: 1, start: box.left, end: plot.tail?.end });
	expect(tail.end).toBeLessThan(empty.start);
	expect(plot.tail?.next).toBe(empty.start);
	expect(empty).toMatchObject({ low: 0.67, high: 0.7, count: 0, height: 0 });
	expect(narrow.count).toBe(coarse.count);
	expect(narrow.height).toBeGreaterThan(coarse.height);
	expect((narrow.end - narrow.start) * narrow.height).toBeCloseTo((coarse.end - coarse.start) * coarse.height);
	expect(narrow.density * (narrow.high - narrow.low) / DRAW_DENSITY_UNIT).toBeCloseTo(30);
	expect(plot.y.ticks.map(({ text }) => text)).toContain('10%');
	const legacy = drawOf(recorded);
	expect(legacy.sampling).toBeNull();
	const legacyPlot = drawSliceDistribution(legacy, assemblyFloor, box, 6, numberFormat, tailShare)!;
	expect(legacyPlot.bars.map(({ count }) => count)).toEqual([1, 3, 3, 2, 1]);
	expect(legacyPlot.guides).toMatchObject([
		{ edge: 'lower', label: 'Historical lower threshold', value: 0.704 },
		{ edge: 'upper', label: 'Historical upper threshold', value: 0.93 },
		{ edge: 'floor', label: 'Current Assembly merge floor', value: assemblyFloor }
	]);
	const noBounds = drawOf({ ...recorded, upper_threshold_before: null });
	expect(drawSliceDistribution(noBounds, assemblyFloor, box, 6, numberFormat, tailShare)?.guides)
		.toEqual([legacyPlot.guides[2]]);
	const floorInTail = 0.6;
	const floored = drawSliceDistribution(legacy, floorInTail, box, 6, numberFormat, tailShare)!;
	expect(floored.guides.at(-1)?.at).toBeGreaterThan(box.left);
	expect(floored.guides.at(-1)?.at).toBeLessThan(tail.end);
	const wrongAttempt = drawOf({ ...recorded, draw_sampling: JSON.stringify({ ...declaration, attempt: 1 }) });
	expect(wrongAttempt).toMatchObject({ bounds: null, invalidSampling: true, slices: null });
	expect(drawSliceDistribution(wrongAttempt, assemblyFloor, box, 6, numberFormat, tailShare)).toBeNull();
	expect(drawOf({ ...recorded, pairs_drawn: 0, slice_outcomes: '{"slices":[]}' })).toMatchObject({ drawn: 0, slices: [] });
	expect(drawOf({ ...recorded, sample_status: 'not_filed', pairs_returned: null })).toMatchObject({ drawn: 10, slices: null });
});

test('the prior trace combines only whole saved bins and normalizes by its own draw total', () => {
	const draw = (bins: [number, number, number][]) => drawOf({
		...now, pairs_drawn: bins.reduce((sum, [, , count]) => sum + count, 0),
		pairs_returned: 0, sample_status: 'measured',
		slice_outcomes: JSON.stringify({ slices: bins.map(([low, high, count]) => ({
			...noReturns, low, high, drawn: count, available: count,
			bucket: low === -1 ? 'fully_dissimilar' : 'middle_coarse'
		})) })
	});
	const current = draw([[-1, 0.4, 1], [0.4, 0.6, 2], [0.6, 0.8, 3], [0.8, 1, 4]]);
	const plot = (previous: ReturnType<typeof drawOf>) =>
		drawSliceDistribution(current, 0.85, frame(640, 220), 6, numberFormat, 0.14, previous)!;
	const compared = plot(draw([[-1, 0.5, 6], [0.5, 0.8, 12], [0.8, 1, 2]]));
	expect(compared.coarsened).toBe(true);
	expect(compared.trace).toHaveLength(2);
	expect(compared.trace[0].at(-1)?.x).toBe(compared.tail?.end);
	expect(compared.trace[1][0].x).toBe(compared.tail?.next);
	for (const bar of compared.bars.slice(0, 3)) {
		expect(bar.comparison).toMatchObject({ low: -1, high: 0.8, drawn: 6, previous: 18 });
		expect(bar.comparison?.density).toBeCloseTo(0.5);
	}
	expect(compared.bars[3].comparison).toMatchObject({ low: 0.8, high: 1, drawn: 4, previous: 2 });
	expect(plot(draw([[-1, 0.5, 6], [0.5, 1, 12]])).trace).toEqual([]);
	expect(plot(draw([])).trace).toEqual([]);
});

test('a pending draw query reserves the plot without pretending to have recorded bounds', async ({}, info) => {
	const compile = serverCompiler(info.outputPath('draw-wait'));
	const href = (file: string) => pathToFileURL(resolve(file)).href;
	const rewrites: Rewrite[] = ['charts/frame', 'charts/label-context', 'charts/readout', 'charts/readout-view',
		'charts/skeleton', 'charts/d3/scoreIntervals', 'console/judge-draw', 'console/judge-observations', 'console/waiting',
		'format', 'number-format'].map((file) => [`$lib/${file}`, href(`src/lib/${file}.ts`)]);
	for (const file of ['components/Panel', 'components/Reserved', 'components/ChartReadout', 'charts/d3/ScoreIntervals']) {
		const name = file.split('/').at(-1)!;
		rewrites.push([`$lib/${file}.svelte`, href(await compile(`src/lib/${file}.svelte`, name, [
			...rewrites, ['./axis', href('src/lib/charts/d3/axis.ts')]
		]))]);
	}
	const route = 'src/routes/console/judgement';
	const module = await compile(`${route}/JudgeDrawIntervals.svelte`, 'JudgeDrawIntervals', [
		...rewrites, ['./judge-trial-style', href(`${route}/judge-trial-style.ts`)]
	]);
	const { default: chart } = await import(href(module));
	const plot = (answer: unknown) => renderConfigured(chart, { props: {
		calendar: [now.date], selected: now.date, rows: new Map(), fit: null, answer, reach: { state: 'missing' },
		knobs: { chart_width: 520, chart_height: 220, shimmer_after_ms: 400 },
		chart: { number_format: numberFormat, tick_density: 6 }, contextShare: null,
		onPick: () => undefined, onRetry: () => undefined
	} }).body;
	const waiting = plot('pending');
	expect(waiting).toContain('data-reserved="judge-draw-intervals"');
	expect(waiting).toContain('aria-busy="true"');
	expect(waiting).not.toContain('data-chart-type="scoreIntervals"');
	const failed = plot({ state: 'unreachable', fault: null });
	expect(failed).not.toContain('aria-busy="true"');
	expect(failed).toContain('Retry draw history');
});

test('daily coverage keeps agreed UNCLEAR separate from split, refused and unclassified returns', () => {
	const summary = { pairs_drawn: 10, pairs_returned: 8, sample_tp: 2, sample_fp: 1, sample_fn: 1, sample_tn: 0 };
	const draw = { ...summary, sample_status: 'measured', slice_outcomes: JSON.stringify({ slices: [
		{ bucket: 'lower_thin', available: 11, low: 0.7, high: 0.8, drawn: 10, yes: 3, no: 1, split: 1, unclear: 1, refused: 2 }
	] }) };
	expect(drawCoverageByOutcome(summary, draw)).toEqual({ yes: 3, no: 1, unclear: 1, split: 1, refused: 2, missing: 2, unclassified: 0 });
	expect(drawCoverageByOutcome(summary, null)).toEqual({ yes: 3, no: 1, unclear: null, split: null, refused: null, missing: 2, unclassified: 4 });
	expect(drawCoverageByOutcome({ ...summary, pairs_returned: null }, null)).toBeNull();
});

const setVersion = (version: string) => JSON.stringify({ 'judges/content-similarity-canaries.json': version });
const canaryReference = {
	date: '2026-11-22', run_id: '2026-11-23-1', attempt: 2,
	config_versions: setVersion('2026-11-19'),
	canary_expectations: '{"same-1":"YES","same-2":"YES","unclear-1":"UNCLEAR","unclear-2":"UNCLEAR","different-1":"NO","different-2":"NO"}',
	canary_answers: '{"same-1":["YES","YES"],"same-2":["YES","YES"],"unclear-1":["NO","NO"],"unclear-2":["NO","NO"],"different-1":["NO","NO"],"different-2":["NO","NO"]}',
	canary_kappa: 0.5, canary_kappa_pairs: 6
};

test('canary lines curve within a set, keep incomplete days visible, and never bridge a gap or set change', () => {
	const days = ['20', '21', '22', '23', '24', '25', '26', '27', '28'].map((day) => `2026-11-${day}`);
	const complete = { canary_expectations: '{"same":"YES"}', canary_answers: '{"same":["YES","YES"]}' };
	const older = { ...complete, config_versions: setVersion('2026-11-18') };
	const recent = { ...complete, config_versions: canaryReference.config_versions };
	const mixed = { ...recent, canary_expectations: '{"a":"YES","b":"YES","c":"YES","d":"YES"}',
		canary_answers: '{"a":["NO","NO"],"b":["UNCLEAR","UNCLEAR"],"c":["YES","YES"],"d":["UNCLEAR","UNCLEAR"]}' };
	const readings = latestJudgeReadings([
		older, older, canaryReference, mixed, recent, { canary_answers: canaryReference.canary_answers },
		{ ...recent, canary_answers: '{"same":[null,"YES"]}' }, recent, { ...recent, config_versions: null }
	].map((cells, index) => ({ ...canaryReference, ...cells, date: days[index],
		canary_expectations: 'canary_expectations' in cells ? cells.canary_expectations : null })));
	const box = frame(520, 108);
	const plot = judgeCanaryTimeline(judgeCanaryDays(days, readings), box, 6);
	const [same, unclear, different] = plot.timelines;
	expect(same.columns[2].point).toMatchObject({ y: box.top, incomplete: false, alone: false });
	expect(unclear.columns[2].point).toMatchObject({ y: plot.stripBottom, incomplete: false, alone: true });
	expect(different.columns[2].point).toMatchObject({ y: box.top, incomplete: false, alone: true });
	expect([same, unclear, different].map(({ columns }) => columns[2].segments.map(({ band }) => band)))
		.toEqual([['YES'], ['NO'], ['NO']]);
	const segments = same.columns[3].segments;
	const height = box.bottom - plot.blockTop;
	expect(segments.map(({ band, height: part }) => [band, part / height]))
		.toEqual([['YES', 0.25], ['UNCLEAR', 0.5], ['NO', 0.25]]);
	expect(same.columns[3].point?.y).toBeCloseTo(plot.stripBottom - (plot.stripBottom - box.top) * 0.25);
	expect(same.columns[5]).toMatchObject({ point: null, segments: [] });
	expect(same.columns[6]).toMatchObject({ point: { y: plot.stripBottom, incomplete: true, alone: true }, segments: [{ band: 'invalid' }] });
	expect(same.columns[8].point).toMatchObject({ y: box.top, alone: true });
	expect(same.path.match(/[MCL]/g)).toEqual(['M', 'L', 'M', 'C', 'C']);
	expect(plot.changes).toEqual([{ date: days[2], x: (same.columns[1].x + same.columns[2].x) / 2 }]);
});

test('the Canaries panel draws a timeline per expected answer in view, with exact selected-day answers and no table', async ({}, testInfo) => {
	const compile = serverCompiler(testInfo.outputPath('canary-chart'));
	const href = (file: string) => pathToFileURL(resolve(file)).href;
	const rewrites: Rewrite[] = ['charts/frame', 'charts/label-context', 'charts/readout', 'charts/readout-view',
		'console/judge-canaries', 'format', 'number-format'].map((file) => [`$lib/${file}`, href(`src/lib/${file}.ts`)]);
	for (const file of ['components/Panel', 'components/ChartReadout']) {
		const name = file.split('/').at(-1)!;
		rewrites.push([`$lib/${file}.svelte`, href(await compile(`src/lib/${file}.svelte`, name, rewrites))]);
	}
	const route = 'src/routes/console/judgement';
	const details = await compile(`${route}/JudgeCanaryDetails.svelte`, 'JudgeCanaryDetails', rewrites);
	const module = await compile(`${route}/JudgeCanaryChart.svelte`, 'JudgeCanaryChart', [
		...rewrites, ['./JudgeCanaryDetails.svelte', href(details)], ['./judge-trial-style', href(`${route}/judge-trial-style.ts`)],
		['./judge-canary-timeline', href(`${route}/judge-canary-timeline.ts`)]
	]);
	const { default: chart } = await import(href(module));
	const plot = (rows: Row[]) => renderConfigured(chart, { props: {
		selected: canaryReference.date, calendar: [canaryReference.date], readings: latestJudgeReadings(rows),
		noteFor: () => 'Unavailable', knobs: { chart_width: 520 },
		chart: { number_format: numberFormat, readout_max_share: 1, sparkline_height_px: 36, tick_density: 6 }
	} }).body.replace(/<!--[\s\S]*?-->/g, '');
	const measured = plot([canaryReference, { ...canaryReference, attempt: 1, canary_expectations: '{"earlier":"YES"}' }]);
	expect(measured.match(/data-chart-name="judge-canaries-(yes|unclear|no)"/g)).toEqual([
		'data-chart-name="judge-canaries-yes"', 'data-chart-name="judge-canaries-unclear"', 'data-chart-name="judge-canaries-no"'
	]);
	expect(measured.match(/\d\/2 matched/g)).toEqual(['2/2 matched', '0/2 matched', '2/2 matched']);
	expect(measured).toMatch(/Expected: UNCLEAR\s+\u00b7\s*Original: NO\s+\u00b7 Reversed: NO/);
	expect(measured).not.toContain('<table');
	expect(measured).not.toContain('model note, unchecked');
	const answered = plot([{ ...canaryReference, canary_expectations: '{"same-1":"YES","different-1":"NO"}' }]);
	expect(answered.match(/data-chart-name="judge-canaries-(yes|unclear|no)"/g)).toEqual([
		'data-chart-name="judge-canaries-yes"', 'data-chart-name="judge-canaries-no"'
	]);
	const hostile = '<img src=x onerror=alert(1)> https://example.test/?a=1&b=2';
	const notes = plot([{ ...canaryReference, canary_reasons: JSON.stringify({
		'same-1': ['YES note stays hidden.', 'YES note stays hidden.'],
		'unclear-1': [hostile, 'Another event.']
	}) }]);
	expect(notes).toContain('Original model note, unchecked:');
	expect(notes).toContain('&lt;img src=x onerror=alert(1)');
	expect(notes).toContain('https://example.test/?a=1&amp;b=2');
	expect(notes).toContain('Reversed model note, unchecked:');
	expect(notes).toContain('Another event.');
	expect(notes).not.toContain('<img');
	expect(notes).not.toContain('href="https://example.test/');
	expect(notes).not.toContain('YES note stays hidden.');
	for (const canary_reasons of [null, '', '{}']) {
		expect(plot([{ ...canaryReference, canary_reasons }])).not.toContain('model note, unchecked');
	}
	expect(plot([{ ...canaryReference, canary_expectations: null }])).toContain('The observed answers are not graded.');
	expect(plot([])).not.toContain('data-chart-type="canaryTimeline"');
});

test('an exact attempt is counted once, with threshold-edge zones and binary cutoff ties', () => {
	const rows = [
		pair('a', 0.93, 'YES'), pair('b', 0.93, 'NO'), pair('c', 0.7, 'YES', 'NO'),
		pair('d', 0.69, 'UNCLEAR'), pair('e', 0.68, null), pair('f', 0.5, 'YES')
	];
	const readings = latestJudgeReadings([{ ...now, pairs_returned: rows.length }]);
	const days = judgePairDays([{ ...rows[0], attempt: 1 }, ...rows], readings);
	const day = days.get(now.date);
	expect(day?.state).toBe('ready');
	if (day?.state !== 'ready' || day.bounds === null) throw new Error('Expected the complete exact-attempt draw.');
	expect(judgeZoneMatrix(day.pairs, day.bounds)).toEqual({
		matrix: {
			yes: { upper: 1, middle: 0, lower: 1 },
			no: { upper: 1, middle: 0, lower: 0 },
			unclear: { upper: 0, middle: 0, lower: 1 },
			split: { upper: 0, middle: 1, lower: 0 }
		},
		refused: 1
	});
	const sweep = judgeCutoffSweep(day.pairs);
	expect(sweep.points.map(({ cutoff }) => cutoff)).toEqual([0.93, 0.5]);
	expect(sweep.atCutoff(0.93)).toMatchObject({ tp: 1, fp: 1, fn: 1, tn: 0, precision: 0.5, recall: 0.5 });
	expect(sweep.atCutoff(1)).toMatchObject({ precision: null, recall: 0 });
	const plot = precisionRecall(sweep.points, [{ ...sweep.atCutoff(0.7), shape: 'lower' }], frame(400, 200), 4);
	expect(plot?.markers[0]).toMatchObject({ shape: 'lower', x: plot?.x.scale(0.5), y: plot?.y.scale(0.5) });
	expect(judgePairDays([...rows, rows[0]], readings).get(now.date)).toEqual({ state: 'invalid' });
	expect(judgePairDays(rows.slice(1), readings).get(now.date)).toEqual({ state: 'incomplete' });
});

test('trial projections ignore an earlier verdict attempt until the exact live pair arrives', async () => {
	const matching = pair('matching', 0.94, 'YES');
	const wrongAttempt = { ...matching, attempt: 1, verdict: 'NO', verdict_swapped: 'NO' };
	const wrongRun = { ...wrongAttempt, attempt: now.attempt, run_id: prior.run_id };
	const threshold = { ...now, pairs_returned: 1, lower_threshold_before: 0.7, sample_recall_90_cutoff: 0.94 };
	const readings = latestJudgeReadings([threshold]);
	const identity = readings.get(now.date)!.identity;
	const range = { from: now.date, to: now.date, days: 1, asked: 1 };
	let session = Symbol();
	let verdicts: Row[] = [wrongAttempt, wrongRun];
	const queries = createQueryWindow({
		currentSession: () => session,
		reach: async () => ({ state: 'quiet' }),
		rows: async (ledger, { from, to }) => {
			const source = ledger === judgePairTrialQuery.ledger ? verdicts : [threshold];
			const rows = source.filter(({ date }) => typeof date === 'string' && date >= from && date <= to);
			const evidence = { first: from, through: to, lostDays: [], setAside: {} };
			return rows.length > 0 ? { state: 'ok', rows, ...evidence } : { state: 'quiet', rows: [], ...evidence };
		}
	});
	const [draw, cutoff, before] = await Promise.all([
		queries.sliceOnce(judgeDrawTrialQuery, range),
		queries.sliceOnce(judgeCutoffTrialQuery, range),
		queries.sliceOnce(judgePairTrialQuery, range)
	]);
	expect(exactJudgeDay(draw.rows, identity)?.lower_threshold_before).toBe(0.7);
	expect(exactJudgeDay(cutoff.rows, identity)?.sample_recall_90_cutoff).toBe(0.94);
	expect(before.rows).toHaveLength(2);
	expect(judgePairDays(before.rows, readings).has(now.date)).toBe(false);

	verdicts = [...verdicts, matching];
	session = Symbol();
	const refreshed = await queries.sliceOnce(judgePairTrialQuery, range);
	expect(judgePairDays(refreshed.rows, readings).get(now.date)).toMatchObject({
		state: 'ready', pairs: [{ score: 0.94, outcome: 'yes' }]
	});
});

test('entropy groups UNCLEAR with split and does not turn absent or refused evidence into consensus', () => {
	const bands = judgeScoreBands(10);
	const [underflow, first, second] = countBandOutcomes([
		{ score: -0.02, outcome: 'refused' }, { score: 0, outcome: 'split' },
		{ score: 0.1, outcome: 'yes' }, { score: 0.1, outcome: 'no' }, { score: 0.2, outcome: 'unclear' }
	], bands);
	expect(judgeEntropy(underflow)).toBeNull();
	expect(judgeEntropy(first)).toBe(0);
	expect(judgeEntropy(second)).toBeCloseTo(1, 12);
	expect(judgeEntropy({ ...noReturns, yes: 2, no: 2, unclear: 1, split: 1, refused: 30 })).toBeCloseTo(Math.log2(3), 12);
});

test('the trial is off without an explicit valid switch and bin count', () => {
	const old = { psi_moderate_min: 0.1, psi_significant_above: 0.25, judge_thin_sample_pairs: 20 };
	expect(judgeObservationRules(old).trialBins).toBeNull();
	expect(judgeObservationRules({ ...old, judge_visual_trial_enabled: 1, judge_visual_trial_score_bins: 8 }).trialBins).toBe(8);
	expect(() => judgeObservationRules({ ...old, judge_visual_trial_enabled: 1 })).toThrow(/score_bins/);
	expect(() => judgeObservationRules({ ...old, judge_visual_trial_context_share: 1 })).toThrow(/context_share/);
});
