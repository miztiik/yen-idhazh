/** Native Summaries reductions and rule boundaries over recorded slices; no browser or site build. */
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { callEnding } from '../src/lib/console/model/call-ending';
import { faithfulness, numberFormat } from './support/number-format';
import { summaryLength } from '../src/lib/console/model/summary-length';
import { summaryInputDays } from '../src/lib/console/model/summary-input-days';
import { articleInputCuts } from '../src/lib/console/model/article-input-cuts';
import { inputTimelines } from '../src/lib/console/model/summary-input-chart';
import { summaryInputReadout } from '../src/lib/console/model/summary-input-readout';
import { frame } from '../src/lib/charts/frame';
import { modelThroughput } from '../src/lib/console/model/model-throughput';
import { modelRuleFor } from '../src/lib/console/model/panels';
import { timingByWordBand } from '../src/lib/console/timing-by-word-band';
import { cutoffDetail, preferredCutoffDay } from '../src/lib/console/model/cutoff-detail';
import { completeModelRule, ruleEvents } from '../src/lib/charts/d3/model-rule';
import { failureRuleRows, failureRules } from '../src/lib/console/failure-rules';
import { settingsRules } from '../src/lib/console/settings-moved';
import { BAND_UNREAD } from '../src/lib/console/band';
import type { SliceResult, Row } from '../src/lib/data/ledger';

function recorded(name: string): Row[] {
	const answer = JSON.parse(readFileSync(resolve('..', 'tests', 'fixtures', 'console', 'model', `${name}.json`), 'utf8')) as SliceResult;
	expect(answer.state).toBe('ok');
	return answer.rows;
}

test('input boxes preserve evaluated quartiles and signed word reduction, independently of extraction outcomes', () => {
	const days = ['2026-12-04', '2026-12-05', '2026-12-06'];
	const evaluate = (date: string, source_words: number, summary_words: number) => ({ date, source_words, summary_words });
	const reading = summaryInputDays([
		evaluate(days[0], 100, 40), evaluate(days[0], 200, 70), evaluate(days[0], 400, 200), evaluate(days[0], 600, 120),
		evaluate(days[0], 14675, 0), evaluate(days[1], 40, 60)
	], days);
	expect(reading.get(days[0])).toMatchObject({ count: 4, min: 100, p25: 175, median: 300, p75: 450, max: 600 });
	expect(reading.get(days[0])?.compression).toBeCloseTo(0.625);
	expect(reading.get(days[1])?.compression).toBe(-0.5);
	expect(reading.has(days[2])).toBe(false);
});

test('ranked cut history keeps distinct articles, observed caps, and true zero separate from missing', () => {
	const days = ['2026-12-04', '2026-12-05', '2026-12-06'];
	const row = (date: string, source_id: string, url_key: string, source_words_before_cap: number | null,
		source_words: number): Row => ({
		date, source_id, url_key, source_words_before_cap, source_words,
		stage: 'summarize', outcome: 'failed', code: 'context_exceeded', summary_words: 0
	});
	const first = row(days[0], 'tech-policy', 'first', 32338, 14675);
	const result = articleInputCuts([
		first, first, row(days[0], 'latent-space', 'second', 19767, 14675),
		row(days[0], 'latent-space', 'third', 16000, 14675),
		row(days[1], 'latent-space', 'second', 14675, 14675),
		row(days[1], 'tech-policy', 'historical', null, 300)
	], days, 5, 2);
	expect(result.feeds).toEqual([{ id: 'latent-space', count: 2 }, { id: 'tech-policy', count: 1 }]);
	expect(result.days.get(days[0])).toMatchObject({
		measured: 3, caps: [14675],
		examples: [
			{ id: 'tech-policy', before: 32338, after: 14675, removed: 17663, outcome: 'context_exceeded' },
			{ id: 'latent-space', before: 19767, after: 14675, removed: 5092, outcome: 'context_exceeded' }
		]
	});
	expect(result.days.get(days[1])).toMatchObject({ measured: 1, counts: new Map(), caps: [] });
	expect(result.days.has(days[2])).toBe(false);
	const inputs = summaryInputDays([{ date: days[0], source_words: 100, summary_words: 160 }], days);
	const charts = inputTimelines(days, inputs, result.days, result.feeds.map(({ id }) => ({ id, label: id })), 14675, {
		frame: frame(540, 220), density: 5, valueTicks: 4, number_format: numberFormat
	});
	expect(charts.words?.axis.scale(14675)).toBeLessThan(charts.words!.axis.scale(100));
	expect(charts.words?.axis.ticks.map(({ value }) => value)).toContain(10000);
	expect(charts.compression?.axis.domain[0]).toBeLessThanOrEqual(-60);
	expect(charts.compression?.axis.domain[1]).toBe(0);
	expect(charts.words?.columns).toEqual(charts.stacked?.columns);
	expect(charts.stacked?.bars.map(({ date, label, value }) => [date, label, value])).toEqual([
		[days[0], 'latent-space', 2], [days[0], 'tech-policy', 1], [days[1], 'No ranked cuts', 0]
	]);
	expect(charts.stacked?.bars[0].y).toBeGreaterThan(charts.stacked!.bars[1].y);
	const tied = articleInputCuts([first, row(days[0], 'latent-space', 'tied', 19767, 14675)], days, 5, 2);
	const tieChart = inputTimelines(days, inputs, tied.days, tied.feeds.map(({ id }) => ({ id, label: id })), 14675, {
		frame: frame(540, 220), density: 5, valueTicks: 4, number_format: numberFormat
	});
	expect(tied.feeds.map(({ id }) => id)).toEqual(['latent-space', 'tech-policy']);
	expect(tieChart.stacked?.bars[0].y).toBeGreaterThan(tieChart.stacked!.bars[1].y);
});

test('compression fits the UTC window without moving measurements or joining a missing day', () => {
	const days = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'];
	const rows = [55, 38, 28, null, 10].flatMap((summary_words, index) => summary_words === null ? [] : [
		{ date: days[index], source_words: 100, summary_words }
	]);
	const box = frame(540, 220);
	const options = { frame: box, density: 5, valueTicks: 6, number_format: numberFormat };
	const charts = (window: readonly string[], readings = rows) =>
		inputTimelines(window, summaryInputDays(readings, window), new Map(), [], 0, options);
	const positive = charts(days);
	const line = positive.compression!.lines[0];
	const axis = positive.compression!.axis;
	expect(positive.compressionLog).toBe(true);
	expect(axis.domain[0]).toBeGreaterThan(0);
	expect(axis.domain[0]).toBeLessThan(45);
	expect(axis.domain[1]).toBeGreaterThan(90);
	expect(axis.domain[1]).toBeLessThanOrEqual(100);
	expect(axis.scale(Math.sqrt(axis.domain[0] * axis.domain[1]))).toBeCloseTo((box.top + box.bottom) / 2);
	expect(line.points.map(({ date }) => date)).toEqual([days[0], days[1], days[2], days[4]]);
	expect(line.path).toContain('C');
	expect(line.path.match(/M/g)).toHaveLength(1);
	expect(line.points.at(-1)?.alone).toBe(true);
	expect(positive.words?.lines.flatMap(({ points }) => points)).toEqual([]);
	expect(charts(days.slice(0, 3)).compression?.axis.domain[1]).toBeLessThan(90);

	const zero = charts(days, [...rows, { date: days[3], source_words: 100, summary_words: 100 }]);
	expect(zero.compressionLog).toBe(false);
	expect(zero.compression?.lines[0].points.find(({ date }) => date === days[3])).toMatchObject({
		value: 0, y: box.bottom, alone: false
	});
});

test('cuts outside the ranked feeds remain in the day total and can earn a swatch in a different window', () => {
	const days = ['2026-12-04', '2026-12-05'];
	const row = (date: string, source_id: string) => ({
		date, source_id, url_key: source_id, source_words: 1923, source_words_before_cap: 3000
	});
	const rows = [...['a', 'b', 'c', 'd', 'e', 'f'].map((id) => row(days[0], id)), row(days[1], 'f')];
	const short = articleInputCuts(rows, [days[0]], 5, 0);
	const long = articleInputCuts(rows, days, 5, 0);
	expect(short.feeds.map(({ id }) => id)).toEqual(['a', 'b', 'c', 'd', 'e']);
	expect(long.feeds.map(({ id }) => id)).toEqual(['f', 'a', 'b', 'c', 'd']);
	const names = long.feeds.map(({ id }) => ({ id, label: id }));
	const readout = summaryInputReadout(days, new Map(), long.days, names, {}, numberFormat);
	expect(readout.events[0]).toContainEqual({ label: 'Other feeds', value: '1', swatch: null });
	expect(readout.events[0][0].value).toBe('6 of 6 measured articles across all feeds');
	expect(readout.events.map((events) => events.find(({ label }) => label === 'f')?.swatch)).toEqual([
		'var(--chart-input-cut-feed-1)', 'var(--chart-input-cut-feed-1)'
	]);
});

test('sparse rules retain every dated fact without moving a boundary onto another measured day', () => {
	const full = completeModelRule({ changes: [
		{ date: '2030-06-12', kind: 'settings', words: 'The prompt changed.' },
		{ date: '2030-06-13', kind: 'checker', words: 'The checker changed.' },
		{ date: '2030-06-14', kind: 'settings', words: 'The runtime changed.' }
	], note: null }, ['2030-06-11', '2030-06-14']);
	if ('declined' in full) throw new Error('A recorded rule was declined.');
	expect(full.changes.map((change) => change.date)).toEqual(['2030-06-14']);
	expect(full.note).toContain('2030-06-12');
	expect(full.note).toContain('2030-06-13');
	expect(ruleEvents(full, ['2030-06-11', '2030-06-14']).lines[1]?.[0]?.value).toBe('The runtime changed.');
});

test('retained metric trends keep model identities and dated setting changes', () => {
	const from = '2030-06-10';
	const to = '2030-06-14';
	const score = (date: string, model_id: string, summary_words: number): Row => ({
		date, run_id: `${date}-1`, model_id, summary_words, compression: 0.2
	});
	const scores = [score(from, 'before-model', 100), score(to, 'after-model', 50)];
	const lengths = summaryLength(scores);
	expect(lengths.map(({ model, median }) => ({ model, median }))).toEqual([
		{ model: 'before-model', median: 100 }, { model: 'after-model', median: 50 }
	]);
	const throughput = modelThroughput(scores.map((row) => ({
		...row, input_tokens: 100, cached_tokens: 0, output_tokens: 100, prefill_ms: 1000, decode_ms: 2000
	})), { start: from, end: to });
	expect(throughput.map((day) => ({ date: day.date, read: day.read.median, write: day.write.median }))).toEqual([
		{ date: from, read: 100, write: 50 }, { date: to, read: 100, write: 50 }
	]);
	const shell = { ...BAND_UNREAD,
		settingsMoved: { compared_from: from, changes: [{ date: to, inputs: ['model_sha256'] }] },
		checkerMoved: { compared_from: from, changes: [] }
	};
	for (const [id, dates] of [
		['model-throughput', throughput.map((day) => day.date)],
		['summary-length', lengths.map((run) => run.date)]
	] as const) {
		const rule = completeModelRule(modelRuleFor(id, shell, { from, to, days: 5, asked: 7 }), dates);
		expect(rule).toMatchObject({
			changes: [{ date: to, kind: 'settings', words: 'the weights changed on this day' }], note: null
		});
	}
});

test('the faithfulness scale stays bounded, never hides a measurement and keeps missing readings null', () => {
	const reduce = (hhem: number | null) => faithfulness([{ date: '2030-06-14', hhem }],
		{ high: 80, low: 50 }, { step: 5, floorMax: 75 });
	const high = reduce(0.97);
	expect(high.floor).toBe(75);
	expect(high.rules.map((rule) => rule.at)).toEqual([80]);
	expect(high.series[0].points[0]).toMatchObject({ value: 97, spread: { low: 97, high: 97 } });
	const low = reduce(0.42);
	expect(low.floor).toBe(40);
	expect(low.floor).toBeLessThanOrEqual(low.days[0].matchLow!);
	expect(low.rules.map((rule) => rule.at)).toEqual([80, 50]);
	const missing = reduce(null);
	expect(missing.floor).toBe(75);
	expect(missing.days[0].matched).toBe(0);
	expect(missing.series[0].points).toEqual([{ date: '2030-06-14', value: null }]);
});

test('recorded native slices drive all eligible model reducers without broadening cells', () => {
	const endingRows = recorded('callEndingQuery');
	const ending = callEnding(endingRows, [...new Set(endingRows.map((row) => String(row.date)))].sort());
	const cells = endingRows.flatMap((r) => [r.summary_finish_reason, r.label_finish_reason]).filter((v) => typeof v === 'string' && v !== '');
	expect(ending.total.reported).toBe(cells.length);
	expect(ending.total.cutoffs).toBe(cells.filter((v) => v === 'length').length);
	const score = faithfulness(recorded('faithfulnessQuery'), { high: 80, low: 50 }, { step: 5, floorMax: 75 });
	expect(score.days.length).toBeGreaterThan(0);
	for (const day of score.days) {
		expect(day.matchLow).toBeLessThanOrEqual(day.matchMid!);
		expect(day.matchHigh).toBeGreaterThanOrEqual(day.matchMid!);
	}
	for (const [name, clock, stamp] of [
		['writeCostQuery', 'write', 'item_ended_at'], ['scoreCostQuery', 'check', 'scored_at']
	] as const) {
		const rows = recorded(name);
		const days = [...new Set(rows.flatMap((row) => typeof row[stamp] === 'string' ? [row[stamp].slice(0, 10)] : []))].sort();
		expect(timingByWordBand(rows, days, clock, { minSamples: 2, today: '2026-08-21' }).measured).toBeGreaterThan(0);
	}
	const lengths = summaryLength(recorded('summaryLengthQuery'));
	expect(lengths.length).toBeGreaterThan(0);
	expect(new Set(lengths.map((r) => r.runId)).size).toBe(lengths.length);
	expect(modelThroughput(recorded('modelThroughputQuery'), { start: '2026-08-01', end: '2026-08-20' }).length).toBeGreaterThan(0);
	const rules = failureRuleRows(recorded('failedRuleQuery'));
	expect(rules.some((row) => row.code === null)).toBe(true);
	expect(failureRules(rules, { start: '2026-08-01', end: '2026-08-20' }, 'summarize').failed).toBeGreaterThanOrEqual(0);
});

test('length cutoffs, normal stops, and other reasons share only the reported-endings denominator', () => {
	const dates = ['2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13'];
	const result = callEnding([
		{ date: dates[0], summary_finish_reason: 'length', label_finish_reason: 'stop', recovered: true },
		{ date: dates[1], summary_finish_reason: 'stop', label_finish_reason: null },
		{ date: dates[1], summary_finish_reason: 'other_runtime_reason' },
		{ date: dates[2], summary_finish_reason: null, label_finish_reason: '', outcome: 'failed', stage: 'summarize' }
	], dates);
	expect(result.total).toEqual({ reported: 4, cutoffs: 1, stops: 2, other: 1 });
	expect(result.days.map(({ endings }) => endings?.cutoffs ?? null)).toEqual([1, 0, null, null]);
	expect(result.days.map(({ endings }) => endings?.reported ?? null)).toEqual([2, 2, null, null]);
});

test('writing bands adapt once across completion days and compare only sufficiently measured days', () => {
	const days = ['2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13'];
	const rows = [days[0], days[1]].flatMap((day, index) =>
		[40, 80, 160, 320].flatMap((source_words) => [1, 2].map((n): Row => ({
			date: days[0], item_ended_at: `${day}T00:00:00Z`, source_words, summarize_ms: n * 1000 * (index + 1)
		}))));
	const result = timingByWordBand([...rows,
		{ item_ended_at: `${days[2]}T00:00:00Z`, source_words: 40, summarize_ms: 1000 },
		{ item_ended_at: `${days[3]}T00:00:00Z`, source_words: 40, summarize_ms: 0 }
	], days, 'write', { minSamples: 2, today: days[3] });
	const first = result.bands[0];
	expect(first).toMatchObject({ low: 0, high: 40, reference: 3000, referenceDays: 2 });
	expect(first.cells.map(({ primary, count }) => [primary, count])).toEqual([[2000, 2], [4000, 2], [1000, 1], [null, 0]]);
	expect(first.cells[0].change).toBeCloseTo(-1 / 3);
	expect(first.cells[2].change).toBeNull();
});

test('checking compares summary words and does not tint the open UTC day', () => {
	const days = ['2026-11-10', '2026-11-11', '2026-11-12'];
	const rows = days.flatMap((day, i) => [100, 101].map((summary_words): Row => ({
		scored_at: `${day}T08:00:00Z`, summary_words, source_words: 2_000, score_ms: 250 * (i + 1)
	})));
	const result = timingByWordBand(rows, days, 'check', { cuts: [100, 160, 200], minSamples: 1, today: days[2] });
	expect(result.bands[0].cells[2]).toMatchObject({ primary: 750, p95: 750, change: null, partial: true });
	expect(result.bands[1].reference).toBe(375);
	expect(result.bands[3].cells[0]).toMatchObject({ count: 0, primary: null });
});

test('cutoff details keep the end instant, recorded work, and summary-slot status on the same item', () => {
	const days = ['2026-11-10', '2026-11-11'];
	const point: Row = { date: days[0], item_ended_at: `${days[1]}T00:03:00Z`, source_words: 467,
		item_total_ms: 120_000, queue_wait_ms: 30_000, source_id: 'feed', item_id: 'item', run_id: 'run' };
	const rows: Row[] = [{ ...point, summary_finish_reason: 'length' },
		{ ...point, item_id: 'unknown', summary_finish_reason: null, label_finish_reason: 'length' },
		{ ...point, date: days[1], summary_finish_reason: 'length', item_total_ms: null }];
	expect(preferredCutoffDay(rows, days)).toBe(days[0]);
	const view = cutoffDetail(rows, days[0]);
	expect(view.datedAxis).toBe(true);
	expect(view.articles).toMatchObject([
		{ endStamp: `${days[1]}T00:03:00Z`, sourceWords: 467, workMs: 120_000, status: 'cutoff', source: 'feed' },
		{ status: 'unknown' }
	]);
	expect(cutoffDetail(rows, days[1]).omittedCutoffs).toBe(1);
});

test('only changes to the scorer mark faithfulness, while the cards keep settings alone', () => {
	const shell = { ...BAND_UNREAD,
		settingsMoved: { compared_from: '2026-08-01', changes: [] },
		checkerMoved: { compared_from: '2026-08-01', changes: [
			{ date: '2026-08-23', score_moved: false }, { date: '2026-08-24', score_moved: false },
			{ date: '2026-08-26', score_moved: true }, { date: '2026-08-29', score_moved: true },
			{ date: '2026-09-24', score_moved: false }
		] }
	};
	const window = { from: '2026-08-01', to: '2026-09-30' };
	const score = settingsRules(shell, window, 'score');
	const cards = settingsRules(shell, window, 'none');
	if ('declined' in score || 'declined' in cards) throw new Error('Recorded rules were declined.');
	expect(score.changes.map((c) => c.date)).toEqual(['2026-08-26', '2026-08-29']);
	expect(cards.changes).toEqual([]);
	expect(settingsRules(shell, { from: '2026-08-20', to: '2026-08-20' }, 'none', 'this one day')).toEqual({
		changes: [], note: 'Nothing changed about how the summaries are written inside this one day.'
	});
});
