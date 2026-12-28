/** Do the Topics tab's readings, chart shapes and fixture say what the topic record holds? */
import { expect, test } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Component } from 'svelte';
import { renderConfigured, serverCompiler } from './support/server-render';
import { clusterSquares } from '../src/lib/charts/d3/clusterSquares';
import { eventBands } from '../src/lib/charts/d3/eventBands';
import { eventThread } from '../src/lib/charts/d3/eventThread';
import { trialGains } from '../src/lib/charts/d3/trialGains';
import {
	cardReadings, countBrokenRules, metricTarget, plantedFailures, readTopicMetrics
} from '../src/lib/console/judgement/summarize-topic-metrics';
import { keptTrialDays, latestTrials, settingWords } from '../src/lib/console/judgement/summarize-topic-trials';
import { numberFormatConfig } from '../src/lib/server/config';
import type { Row } from '../src/lib/data/ledger';
import { topicLedgerRows, writeTopicTreeView } from '../scripts/canary-day/file-topic-tree';
import { TopicMetricsRegistrySchema } from '../../packages/common-contracts/src/schemas/config-files/topic-metrics.schema';
import { TopicMetricsRowSchema } from '../../packages/common-contracts/src/schemas/topic-metrics-row.schema';
import { TOPIC_TREE_VIEW_PATH, TopicTreeViewSchema } from '../../packages/common-contracts/src/schemas/topic-tree-view.schema';
import { TreeSettingTrialsRowSchema } from '../../packages/common-contracts/src/schemas/tree-setting-trials-row.schema';

const frontend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const registry = TopicMetricsRegistrySchema.parse(
	JSON.parse(readFileSync(path.join(frontend, '..', 'config', 'topic-metrics.json'), 'utf8')));
const version = registry.metrics[0]!.version;
const calendar = ['2026-08-18', '2026-08-19', '2026-08-20'];

function measured(metric_id: string, date: string, numerator: number, denominator: number, extra: Partial<Row> = {}): Row {
	return {
		metric_id, date, run_id: `${date}-1`, numerator, denominator, population: 'live', metric_version: version,
		interval_low: null, interval_high: null, ...extra
	};
}

const reading = (rows: Row[], id: string) => readTopicMetrics(rows, registry, calendar).find((one) => one.metric.id === id)!;

test('a day with several runs weighs each run by its cases and keeps no interval, and a count of runs adds up', () => {
	const rows = [
		measured('new_unassigned_share', '2026-08-20', 1, 10, { interval_low: 0, interval_high: 0.2 }),
		measured('new_unassigned_share', '2026-08-20', 9, 10, { run_id: '2026-08-20-2' }),
		measured('events_recovered', '2026-08-20', 1, 1),
		measured('events_recovered', '2026-08-20', 2, 1, { run_id: '2026-08-20-2' })
	];
	expect(reading(rows, 'new_unassigned_share').now).toMatchObject({ value: 0.5, low: null, high: null });
	expect(reading(rows, 'new_unassigned_share').offTarget).toBe(true);
	expect(reading(rows, 'events_recovered').now!.value).toBe(3);
});

test('a tune replay or an older definition of a measure is not read as the live tree', () => {
	const rows = [
		measured('outlier_share', '2026-08-19', 2, 10),
		measured('outlier_share', '2026-08-20', 9, 10, { population: 'tune' }),
		measured('outlier_share', '2026-08-20', 9, 10, { metric_version: '2020-01-01' })
	];
	expect(reading(rows, 'outlier_share').now).toMatchObject({ date: '2026-08-19', value: 0.2 });
	expect(reading(rows, 'outlier_share').offTarget).toBe(false);
	expect(reading(rows, 'outlier_share').days).toEqual([null, expect.objectContaining({ value: 0.2 }), null]);
});

test('broken tree rules come from the newest run of each rule, and a missed planted case marks its day', () => {
	const rows = [
		measured('events_across_topics', '2026-08-20', 2, 14),
		measured('events_across_topics', '2026-08-20', 0, 14, { run_id: '2026-08-20-2' }),
		measured('events_partly_unplaced', '2026-08-19', 1, 14),
		measured('judge_planted_caught', '2026-08-18', 7, 8),
		measured('judge_planted_caught', '2026-08-19', 8, 8)
	];
	expect(countBrokenRules(rows, registry)).toMatchObject({ count: 1, asOf: '2026-08-20' });
	expect(plantedFailures(readTopicMetrics(rows, registry, calendar), calendar)).toEqual(['2026-08-18']);
});

test('a new registry entry appears in its level table with no code change', async () => {
	const added = TopicMetricsRegistrySchema.parse({
		...registry,
		metrics: [...registry.metrics, {
			...registry.metrics.find((metric) => metric.id === 'events_recovered')!,
			id: 'events_renamed', name: 'Events renamed', meaning: 'Events given a new name.',
			direction: 'lower', target: { at_most: 2 }, adds_over_runs: true
		}]
	});
	const readings = readTopicMetrics([measured('events_renamed', '2026-08-20', 5, 1)], added, calendar);
	const card = cardReadings(readings, 'event');

	const compiled = serverCompiler(path.join(frontend, 'test-results', 'topic-tree'));
	const rewrite = [
		['$lib/components/ChartReadout.svelte', './ChartReadout.server.mjs'],
		['$lib/components/Sparkline.svelte', './Sparkline.server.mjs'],
		['./TopicGlyph.svelte', './TopicGlyph.server.mjs']
	] as const;
	await compiled('src/lib/components/ChartReadout.svelte', 'ChartReadout', rewrite);
	await compiled('src/lib/components/Sparkline.svelte', 'Sparkline', rewrite);
	await compiled('src/routes/console/judgement/TopicGlyph.svelte', 'TopicGlyph', rewrite);
	const module = await compiled('src/routes/console/judgement/TopicMetricTable.svelte', 'TopicMetricTable', rewrite);
	const table = (await import(pathToFileURL(module).href)) as { default: Component<Record<string, unknown>> };
	const html = renderConfigured(table.default, {
		props: { id: 't', title: 'Events', readings: card.all, calendar, numbers: numberFormatConfig(), maxShare: 0.5 }
	}).body;

	const row = html.split('data-metric="events_renamed"')[1]!.split('</tr>')[0]!;
	expect(row).toContain('Events renamed');
	expect(row).toContain(metricTarget(added.metrics.at(-1)!, numberFormatConfig()));
	// A watch row states its miss with a hollow mark, never the verdict colour.
	expect(row).toContain('aria-label="Off target"');
	expect(row).toContain('glyph hollow');
});

test('each trial shows its newest state, colours only a clear gain or loss, and marks the adopted days', () => {
	const trial = (trial_id: string, date: string, status: string, gain: number[] | null, level = 'event'): Row => ({
		trial_id, date, run_id: `${date}-1`, level, status, setting: '{"tree":{"founder_floor":0.77}}',
		gain: gain?.[0] ?? null, gain_low: gain?.[1] ?? null, gain_high: gain?.[2] ?? null
	});
	const rows = [
		trial('a', '2026-08-18', 'tried', null),
		trial('a', '2026-08-19', 'active', [0.03, 0.01, 0.05]),
		trial('b', '2026-08-20', 'held', [0.01, -0.02, 0.04]),
		trial('c', '2026-08-18', 'rolled_back', [-0.02, -0.05, -0.01]),
		// The night files the setting in force again; that is neither a new state nor a new adoption.
		{ ...trial('a', '2026-08-20', 'active', null), reason: 'carried: the setting in force' }
	];
	expect(latestTrials(rows, 5).map((one) => [one.id, one.status, one.direction])).toEqual([
		['b', 'held', null], ['a', 'active', 'better'], ['c', 'rolled_back', 'worse']
	]);
	expect(latestTrials(rows, 1)).toHaveLength(1);
	expect(keptTrialDays(rows, 'event', calendar)).toEqual([{ date: '2026-08-19', words: 'tree founder floor 0.77' }]);
	expect(settingWords('not json')).toBe('not json');
});

test('a thread places its clusters in time and draws each cluster\'s strongest link at rest', () => {
	const clusters = [
		{ id: 'late', at: '2026-08-20T00:00:00Z', reports: 4 },
		{ id: 'first', at: '2026-08-10T00:00:00Z', reports: 1 },
		{ id: 'middle', at: '2026-08-15T00:00:00Z', reports: 1 }
	];
	const link = (kind: 'follows' | 'related', source: string, target: string, weight: number, at = 'r1') =>
		({ kind, source, target, weight, version: at });
	const drawn = eventThread(clusters, [
		link('follows', 'late', 'middle', 0.9), link('follows', 'middle', 'first', 0.8),
		link('related', 'late', 'first', 0.99, 'r0'), link('follows', 'late', 'gone', 1)
	], { width: 220, height: 120, radius: { min: 5, max: 10 }, relationVersion: 'r1' });
	expect(drawn.nodes.map((node) => [node.id, Math.round(node.x)])).toEqual([['first', 10], ['middle', 110], ['late', 210]]);
	expect(drawn.nodes[2]!.r).toBe(10);
	// The link weighed by another rule never beats one weighed by the current rule.
	expect(drawn.arcs.map((arc) => [arc.kind, arc.strongest])).toEqual([['follows', true], ['follows', true], ['related', false]]);
	const controlY = (at: number) => Number(/Q[^,]+,([-\d.]+)/.exec(drawn.arcs[at]!.path)![1]);
	expect(controlY(0)).toBeLessThan(drawn.axis);
	expect(controlY(2)).toBeGreaterThan(drawn.axis);
});

test('a lineage band opens with a ring, thins to a line when dormant and curves into its heir', () => {
	const days = ['2026-08-16', '2026-08-17', '2026-08-18', '2026-08-19', '2026-08-20'];
	const shapes = eventBands([
		{ key: 'heir', kind: 'event', activity: [1, 1, 1, 2, 2], states: [{ from: '2026-08-16', state: 'active' }] },
		{ key: 'gone', kind: 'event', activity: [null, 2, 1, null, null],
			states: [{ from: '2026-08-17', state: 'emerging' }, { from: '2026-08-18', state: 'dormant' }] }
	], [{ key: 'm', op: 'merge', from: ['gone'], into: ['heir'], day: '2026-08-18' }],
		{ days, width: 400, labelHeight: 10, bandMax: 20, rowGap: 4, endRoom: 40 });
	const [heir, gone] = shapes.rows;
	expect(heir!.ring).toBeNull();
	expect(gone!.ring).not.toBeNull();
	expect(gone!.segments.map((segment) => [segment.state, segment.hairline])).toEqual([['emerging', false], ['dormant', true]]);
	expect(shapes.curves).toHaveLength(1);
	expect(shapes.curves[0]!.path).toContain(`${shapes.xs[2]},${heir!.centre}`);
});

test('report squares wrap at the row width, and no change sits in the middle of the gains', () => {
	const row = clusterSquares(7, { width: 40, size: 10, gap: 2 });
	expect(row.squares.map((square) => square.y)).toEqual([0, 0, 0, 12, 12, 12, 24]);
	expect(row.height).toBe(34);
	const gains = trialGains([{ value: 0.02, low: -0.04, high: 0.04 }, null], 200, 0);
	expect(gains.zero).toBe(100);
	expect(gains.marks).toEqual([{ x: 150, low: 0, high: 200 }, null]);
});

test('the fixture gives every Topics panel something to draw, and the site copy stages its view', () => {
	const writes = topicLedgerRows();
	const rowsOf = (ledger: string) => writes.filter((write) => write.ledger === ledger).flatMap((write) => write.rows);
	const metricRows = rowsOf('topic-metrics').map((row) => TopicMetricsRowSchema.parse(row));
	const trialRows = rowsOf('tree-setting-trials').map((row) => TreeSettingTrialsRowSchema.parse(row));
	const window = Array.from({ length: 7 }, (_, at) => `2026-08-${String(14 + at).padStart(2, '0')}`);
	const readings = readTopicMetrics(metricRows, registry, window);
	expect(readings.filter((one) => one.offTarget).map((one) => one.metric.id)).toContain('outlier_share');
	expect(latestTrials(trialRows, 10).map((one) => one.status).sort()).toEqual(['active', 'held', 'rolled_back', 'tried']);

	const state = path.join(frontend, 'test-results', 'topic-tree', 'state');
	mkdirSync(state, { recursive: true });
	writeTopicTreeView(state);
	const staged = TOPIC_TREE_VIEW_PATH.split('/').slice(1);
	const view = TopicTreeViewSchema.parse(JSON.parse(readFileSync(path.join(state, ...staged), 'utf8')));
	expect(view.changes.map((change) => `${change.op} ${change.level}`).sort())
		.toEqual(['merge event', 'merge topic', 'split event']);
	expect(view.events.some((event) => event.links.some((link) => link.kind === 'related'))).toBe(true);
	expect(view.cluster_days.at(-1)!.clusters[0]!.reports.map((report) => report.mark))
		.toEqual(['agreed', 'agreed', 'intruder', 'missing']);
	// The site copy is plain JavaScript, so it spells the contract's path itself.
	const stage = readFileSync(path.join(frontend, 'scripts', 'stage-publication.mjs'), 'utf8');
	const spelled = staged.map((part) => `'${part}'`).join(', ');
	expect(stage).toContain(`join(stateRoot, ${spelled})`);
	expect(stage).toContain(`join('static', 'state', ${spelled})`);
});
