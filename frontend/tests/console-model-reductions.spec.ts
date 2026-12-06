/** Native Summaries reductions and rule boundaries over recorded slices; no browser or site build. */
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { callEnding } from '../src/lib/console/model/call-ending';
import { faithfulness } from './support/number-format';
import { summaryLength } from '../src/lib/console/model/summary-length';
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
