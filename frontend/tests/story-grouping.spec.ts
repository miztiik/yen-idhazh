import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import {
	bridgeGroupingRuns,
	groupingDays,
	groupingReadings,
	storyClusterRunReadings,
	storyGroupingReadings,
	summarizeGrouping
} from '../src/lib/console/model/story-grouping';
import {
	buildAcceptedMergesParts,
	buildCohesionCorridorChart,
	buildContinuitySkipsParts,
	buildCoverageVolumeChart,
	buildGuardVetoesParts,
	buildJudgePurityCharts,
	buildOutletMixParts,
	buildRecipeChangeRule,
	buildSilhouetteDbcvChart,
	buildSingleGeometryTrend,
	buildStage2OutcomesChart,
	buildStageLatencyChart,
	buildUuidLifecycleChart,
	buildVectorCacheChart,
	deriveStoryClusterRunDayView,
	formatClusterSelectionHeading,
	formatJudgeSelectionHeading,
	parseDecisionStrataOutcomes,
	settleJudgePurityReadings
} from '../src/lib/console/model/story-cluster-charts';
import { resolveStoryClusterTab, STORY_CLUSTER_TABS } from '../src/lib/console/model/story-cluster-tabs';
import { frame } from '../src/lib/charts/frame';
import { committedFloor } from '../src/lib/server/config';
import { numberFormat } from './support/number-format';
import { renderConfigured, serverCompiler, type Rewrite } from './support/server-render';

const quiet = {
	date: '2026-12-05', recipe_sha256: 'a'.repeat(64),
	items_published: 10, items_grouping_eligible: 8, items_folded: 0,
	groups_with_folds: 0, largest_group_size: 0
};
const withFold = {
	...quiet, date: '2026-12-07', items_published: 9, items_grouping_eligible: 6,
	items_folded: 3, groups_with_folds: 2, largest_group_size: 3
};

test('a window includes every group lead and divides by assessed, not published, articles', () => {
	const days = groupingReadings([withFold, quiet])!;
	expect(days.map((day) => day.date)).toEqual([quiet.date, withFold.date]);
	expect(summarizeGrouping(days)).toMatchObject({
		grouped: 5, assessed: 14, published: 19, share: 5 / 14,
		largest: { date: withFold.date, largest_group_size: 3 }
	});
});

test('an assessed zero differs from missing or unassessed evidence', () => {
	const unassessed = { ...quiet, date: '2026-12-08', items_grouping_eligible: 0 };
	const missing = '2026-08-06';
	expect(groupingDays(groupingReadings([withFold, quiet, unassessed])!, [quiet.date, missing, withFold.date, unassessed.date]))
		.toEqual([
			{ date: quiet.date, published: 10, assessed: 8, grouped: 0, groups: 0, largest: 0 },
			{ date: missing, published: null, assessed: null, grouped: null, groups: null, largest: null },
			{ date: withFold.date, published: 9, assessed: 6, grouped: 5, groups: 2, largest: 3 },
			{ date: unassessed.date, published: 10, assessed: 0, grouped: null, groups: null, largest: null }
		]);
	expect(summarizeGrouping(groupingReadings([quiet])!).share).toBe(0);
	expect(summarizeGrouping([]).share).toBeNull();
	expect(summarizeGrouping(groupingReadings([unassessed])!).share).toBeNull();
	expect(groupingReadings([quiet, quiet])).toBeNull();
	expect(groupingReadings([{ ...withFold, largest_group_size: 4 }])).toBeNull();
	expect(groupingReadings([{ ...quiet, items_folded: null }])).toBeNull();
	expect(groupingReadings([{ ...quiet, recipe_sha256: 'unbound' }])).toBeNull();
});

test('committedFloor reads 0.85 directly from config/cluster-stories/presets/initial.json', () => {
	expect(committedFloor()).toBe(0.85);
	expect(STORY_CLUSTER_TABS.map((tab) => tab.id)).toEqual([
		'coverage', 'geometry', 'guardrails', 'purity', 'runtime'
	]);
	expect(resolveStoryClusterTab('guardrails')).toBe('guardrails');
	expect(resolveStoryClusterTab('unknown-tab')).toBe('coverage');
});

test('bridges 2026-12-04..2026-12-07 story-grouping, preserves null on pre-rollup rows, and projects By run | By day across all 5 tabs', () => {
	const legacyGroupingRows = storyGroupingReadings([
		{
			date: '2026-12-04',
			observation_revision: 1,
			digest_revision: 1,
			grouping_config_sha256: '1'.repeat(64),
			items_published: 12,
			items_grouping_eligible: 10,
			items_folded: 2,
			groups_with_folds: 1,
			largest_group_size: 3
		},
		{
			date: '2026-12-07',
			observation_revision: 1,
			digest_revision: 1,
			grouping_config_sha256: '1'.repeat(64),
			items_published: 10,
			items_grouping_eligible: 8,
			items_folded: 1,
			groups_with_folds: 1,
			largest_group_size: 2
		}
	])!;

	const clusterRows = storyClusterRunReadings([
		// Overlaps 2026-12-07: story-clusters must win over story-grouping on 2026-12-07!
		{
			date: '2026-12-07',
			observation_revision: 1,
			digest_revision: 2,
			recipe_sha256: '2'.repeat(64),
			items_published: 14,
			items_grouping_eligible: 12,
			items_folded: 4,
			groups_with_folds: 2,
			largest_group_size: 3
		},
		// Pre-rollup 2026-12-08 row: all 38 rollup fields remain null, never fake zeros!
		{
			date: '2026-12-08',
			observation_revision: 1,
			digest_revision: 1,
			recipe_sha256: '2'.repeat(64),
			items_published: 11,
			items_grouping_eligible: 9,
			items_folded: 2,
			groups_with_folds: 1,
			largest_group_size: 3
		},
		// Multi-run 2026-12-13 observations (rev 1 and rev 2):
		{
			date: '2026-12-13',
			observation_revision: 1,
			digest_revision: 1,
			source_delivery: '2026-12-13-1',
			recipe_sha256: '3'.repeat(64),
			items_published: 16,
			items_grouping_eligible: 14,
			items_folded: 3,
			groups_with_folds: 2,
			largest_group_size: 3,
			observed_at_utc: '2026-12-13T06:10:00.000Z',
			multi_outlet_groups_today: 1,
			same_outlet_only_groups_today: 1,
			faithful_outlet_coverage_sum: 3,
			total_outlet_coverage_sum: 4,
			groups_with_earlier_outlets_36h: 1,
			items_linked_earlier_36h: 2,
			grouped_centroid_mean_cosine: 0.9,
			worst_group_centroid_min_cosine: 0.86,
			p10_group_centroid_min_cosine: 0.87,
			boilerplate_collapsed_groups: 0,
			grouped_median_summary_words: 72,
			silhouette_grouped: 0.34,
			silhouette_all: 0.28,
			davies_bouldin_index: 0.95,
			calinski_harabasz_index: 18.2,
			dbcv_index: 0.22,
			hubness_skewness_k10: 0.75,
			items_skipped_missing_time: 1,
			items_skipped_other: 1,
			merges_by_headline: 1,
			merges_by_singleton_cosine: 1,
			merges_by_centroid_guard: 1,
			merges_by_title_relax: 0,
			merges_vetoed_anchor: 2,
			merges_vetoed_same_outlet: 1,
			merges_vetoed_diameter: 0,
			merges_verified_same_event: 2,
			merges_rejected_different_event: 1,
			merges_deferred_stage2: 1,
			active_cluster_count: 6,
			lifecycle_merged_count: 1,
			lifecycle_expired_count: 0,
			encode_elapsed_ms: 420,
			cluster_elapsed_ms: 15,
			verify_elapsed_ms: 180,
			vector_cache_hits: 8,
			vector_cache_misses: 20
		},
		{
			date: '2026-12-13',
			observation_revision: 2,
			digest_revision: 2,
			source_delivery: '2026-12-13-2',
			recipe_sha256: '3'.repeat(64),
			items_published: 20,
			items_grouping_eligible: 18,
			items_folded: 5,
			groups_with_folds: 3,
			largest_group_size: 4,
			observed_at_utc: '2026-12-13T12:10:00.000Z',
			multi_outlet_groups_today: 2,
			same_outlet_only_groups_today: 1,
			faithful_outlet_coverage_sum: 6,
			total_outlet_coverage_sum: 7,
			groups_with_earlier_outlets_36h: 2,
			items_linked_earlier_36h: 4,
			grouped_centroid_mean_cosine: 0.92,
			worst_group_centroid_min_cosine: 0.87,
			p10_group_centroid_min_cosine: 0.88,
			boilerplate_collapsed_groups: 1,
			grouped_median_summary_words: 84.5,
			silhouette_grouped: 0.41,
			silhouette_all: 0.33,
			davies_bouldin_index: 0.82,
			calinski_harabasz_index: 24.6,
			dbcv_index: 0.27,
			hubness_skewness_k10: 0.62,
			items_skipped_missing_time: 1,
			items_skipped_other: 1,
			merges_by_headline: 2,
			merges_by_singleton_cosine: 2,
			merges_by_centroid_guard: 1,
			merges_by_title_relax: 0,
			merges_vetoed_anchor: 3,
			merges_vetoed_same_outlet: 1,
			merges_vetoed_diameter: 1,
			merges_verified_same_event: 3,
			merges_rejected_different_event: 2,
			merges_deferred_stage2: 0,
			active_cluster_count: 8,
			lifecycle_merged_count: 1,
			lifecycle_expired_count: 2,
			encode_elapsed_ms: 210,
			cluster_elapsed_ms: 22,
			verify_elapsed_ms: 240,
			vector_cache_hits: 24,
			vector_cache_misses: 12
		}
	])!;

	// Duplicate (date, observation_revision) is rejected fail-closed.
	const dupRow = { ...withFold, observation_revision: 1 };
	expect(storyClusterRunReadings([dupRow, dupRow])).toBeNull();

	const bridged = bridgeGroupingRuns(clusterRows, legacyGroupingRows);
	expect(bridged.map((r) => [r.date, r.observation_revision, r.from_legacy_grouping])).toEqual([
		['2026-12-04', 1, true],
		['2026-12-07', 1, false],
		['2026-12-08', 1, false],
		['2026-12-13', 1, false],
		['2026-12-13', 2, false]
	]);
	// Legacy rows retain null rollups (never fake zeros).
	expect(bridged[0]!.grouped_centroid_mean_cosine).toBeNull();
	expect(bridged[2]!.merges_vetoed_anchor).toBeNull();

	const calendar = [
		'2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07',
		'2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'
	];
	const byRun = deriveStoryClusterRunDayView({
		runs: bridged,
		calendar,
		requestedGrain: 'run',
		plotWidth: 680
	});
	const byDay = deriveStoryClusterRunDayView({
		runs: bridged,
		calendar,
		requestedGrain: 'day',
		plotWidth: 680
	});
	expect(byRun.hasPerRunEvidence).toBe(true);
	expect(byRun.effectiveGrain).toBe('run');
	expect(byRun.autoCollapsed).toBe(false);
	expect(byRun.items).toHaveLength(5);
	// 10 calendar days + 1 extra run on 2026-12-13 = 11 distinct hoverable/plotted slots in By run!
	expect(byRun.slots).toHaveLength(11);
	expect(byDay.effectiveGrain).toBe('day');
	expect(byDay.slots).toHaveLength(10);
	expect(byRun.settledDays).toHaveLength(4);
	// Daily settlement on 2026-12-13 picks rev 2 (8 grouped articles = 5 folded + 3 groups).
	expect(byRun.bySettledDay.get('2026-12-13')?.items_folded).toBe(5);
	expect(byRun.legacyOnlyCount).toBe(3);
	expect(byRun.firstUpgradedDate).toBe('2026-12-13');

	// Auto-collapse on 30d window
	const wideCalendar = Array.from({ length: 30 }, (_, idx) => `2026-12-${String((idx % 28) + 1).padStart(2, '0')}`);
	expect(
		deriveStoryClusterRunDayView({ runs: bridged, calendar: wideCalendar, requestedGrain: 'run', plotWidth: 680 })
			.autoCollapsed
	).toBe(true);

	// Single-run-per-day window (even with observation_revision = 7) disables per-run grain and never prints "rev 7 of 1".
	const singleRunRows = storyClusterRunReadings([
		{
			...withFold,
			date: '2026-12-15',
			observation_revision: 7,
			digest_revision: 7,
			observed_at_utc: '2026-12-15T16:12:33.994Z'
		}
	])!;
	const singleRunView = deriveStoryClusterRunDayView({
		runs: singleRunRows,
		calendar: ['2026-12-14', '2026-12-15'],
		requestedGrain: 'run',
		plotWidth: 680
	});
	expect(singleRunView.hasPerRunEvidence).toBe(false);
	expect(singleRunView.effectiveGrain).toBe('day');
	expect(formatClusterSelectionHeading(singleRunView.items[0]!)).toBe('15 December 2026 UTC (16:12 UTC, rev 7)');
	expect(formatClusterSelectionHeading(singleRunView.items[0]!)).not.toContain('of 1');
	expect(formatClusterSelectionHeading(byRun.items[3]!)).toBe('13 December 2026 UTC (rev 1 of 2, 06:10 UTC)');
	expect(formatClusterSelectionHeading(byRun.items[4]!)).toBe('13 December 2026 UTC (rev 2 of 2, 12:10 UTC)');

	const box = frame(760, 220);
	const rule = buildRecipeChangeRule(byRun.settledDays);
	expect(rule).toMatchObject({
		note: null,
		changes: [{ date: '2026-12-07', kind: 'settings' }, { date: '2026-12-13', kind: 'settings' }]
	});

	// Tab 1 builders: keeps historical 07Dec and 13Dec recipe boundaries, syncs PartsOfOne to newest/active, non-overlapping.
	const covRun = buildCoverageVolumeChart({
		calendar, view: byRun, lostDays: new Set(), frame: box, density: 6, numberFormat
	});
	const covDay = buildCoverageVolumeChart({
		calendar, view: byDay, lostDays: new Set(), frame: box, density: 6, numberFormat
	});
	expect(covRun.geometry?.columns).toHaveLength(11);
	expect(covDay.geometry?.columns).toHaveLength(10);
	expect(covRun.geometry?.lines[0]?.points).toHaveLength(5);
	expect(covDay.geometry?.lines[0]?.points).toHaveLength(4);
	expect(covRun.geometry?.boundaries.map((b) => b.date)).toEqual(['2026-12-07', '2026-12-13']);

	const outletParts = buildOutletMixParts(byRun, byRun.items.at(-1)!, numberFormat);
	expect(outletParts.geometry?.overlapping).toBe(false);
	expect(outletParts.activeIndex).toBe(1); // rests on newest run (rev 2), never stuck on index 0!
	expect(buildOutletMixParts(byRun, byRun.items[3]!, numberFormat).activeIndex).toBe(0); // updates live on hover/pin!
	const contParts = buildContinuitySkipsParts(byRun, byRun.items.at(-1)!, numberFormat);
	expect(contParts.geometry?.overlapping).toBe(false);

	// Tab 2 builders: tightly windowed [80, 100] % domain, scoped recipe rules (no pre-13Dec or first-point orphan rules), plain integer word ticks.
	const coh = buildCohesionCorridorChart({
		calendar, view: byRun, lostDays: new Set(), frame: box, density: 6, numberFormat, committedFloor: 0.85
	});
	expect(coh.geometry?.axis.domain).toEqual([80, 100]);
	expect(coh.geometry?.rules.map((r) => r.label)).toEqual(['Merge floor (85%)']);
	expect(coh.geometry?.boundaries).toEqual([]);
	expect(coh.readout.columns.at(-1)).toContain('13 Dec 2026 UTC, rev 2 (12:10 UTC)');
	expect(coh.readout.series[0]?.values.at(-1)).toBe('92.0%');

	const sil = buildSilhouetteDbcvChart({
		calendar, view: byRun, lostDays: new Set(), frame: box, density: 6, numberFormat
	});
	expect(sil.geometry).not.toBeNull();
	expect(sil.geometry?.boundaries).toEqual([]);
	expect(sil.geometry?.rules.map((r) => r.label)).toEqual(['Separation target (25%)', 'Density target (15%)']);

	const wordsTrend = buildSingleGeometryTrend({
		calendar,
		view: byRun,
		lostDays: new Set(),
		frame: box,
		density: 6,
		numberFormat,
		label: 'Median summary length',
		token: '--chart-4',
		readValue: (r) => r.grouped_median_summary_words,
		nullReason: 'No multi-article groups',
		integerTicks: true,
		valueFormat: (v) => String(Math.round(v)),
		readoutFormat: (v) => `${Math.round(v)} words`
	});
	expect(wordsTrend.geometry?.axis.ticks.every((t) => !t.text.includes('words'))).toBe(true);
	expect(wordsTrend.readout.series[0]?.values.at(-1)).toBe('85 words');

	// Tab 3 builders: separate accepted merges vs candidate pairs vetoed, zero-keys omitted, categorical Stage-2 tokens & inactive EmptyState.
	const accepted = buildAcceptedMergesParts(byRun, byRun.items.at(-1)!, numberFormat);
	const vetoed = buildGuardVetoesParts(byRun, byRun.items.at(-1)!, numberFormat);
	expect(accepted.geometry?.overlapping).toBe(false);
	expect(accepted.geometry?.key.map((k) => k.label)).not.toContain('Relaxed title'); // 0 across window omitted!
	expect(accepted.totals).toEqual([3, 5]);
	expect(vetoed.geometry?.overlapping).toBe(false);
	expect(vetoed.totals).toEqual([3, 5]);

	const stage2Run = buildStage2OutcomesChart({
		calendar, view: byRun, lostDays: new Set(), frame: box, density: 6, numberFormat
	});
	const stage2Day = buildStage2OutcomesChart({
		calendar, view: byDay, lostDays: new Set(), frame: box, density: 6, numberFormat
	});
	expect(stage2Run.geometry?.bars.every((b) => !b.token.startsWith('--fill-'))).toBe(true);
	expect(stage2Run.geometry?.bars.length).toBeGreaterThan(stage2Day.geometry?.bars.length ?? 0);

	const inactiveStage2Runs = bridged.map((r) => ({
		...r,
		merges_verified_same_event: r.observed_at_utc ? 0 : null,
		merges_deferred_stage2: r.observed_at_utc ? 0 : null,
		merges_rejected_different_event: r.observed_at_utc ? 0 : null
	}));
	const inactiveView = deriveStoryClusterRunDayView({
		runs: inactiveStage2Runs, calendar, requestedGrain: 'day', plotWidth: 680
	});
	expect(
		buildStage2OutcomesChart({
			calendar, view: inactiveView, lostDays: new Set(), frame: box, density: 6, numberFormat
		}).geometry
	).toBeNull();

	// Tab 4 builders (Judge & Purity)
	const strataJson = JSON.stringify({
		strata: [
			{
				stratum: 'accepted_merge',
				eligible_count: 20,
				sampled_count: 10,
				sampling_probability: 0.5,
				completed_count: 10,
				agreed_count: 9,
				yes: 8,
				no: 1,
				unclear: 0,
				split: 1,
				refused: 0,
				estimated_yes_rate: 0.888
			},
			{
				stratum: 'anchor_vetoed',
				eligible_count: 15,
				sampled_count: 5,
				sampling_probability: 1 / 3,
				completed_count: 5,
				agreed_count: 5,
				yes: 0,
				no: 5,
				unclear: 0,
				split: 0,
				refused: 0,
				estimated_yes_rate: 0
			}
		]
	});
	expect(parseDecisionStrataOutcomes('malformed json')).toBeNull();
	const judgePurity = settleJudgePurityReadings([
		{
			date: '2026-12-09',
			run_id: '2026-12-10-1',
			attempt: 1,
			judge_model: 'qwen-judge',
			sample_status: 'measured',
			sample_precision: 0.91,
			sample_recall: 0.86,
			sample_f0_5: 0.9,
			estimated_false_merge_rate: 0.032,
			estimated_missed_merge_rate: 0.041,
			decision_strata_outcomes: strataJson
		}
	]);
	expect(formatJudgeSelectionHeading(judgePurity[0]!)).toBe('9 December 2026 UTC (nightly Judge)');
	const purityBuilt = buildJudgePurityCharts({
		calendar,
		readings: judgePurity,
		activeDate: '2026-12-09',
		frame: box,
		density: 6,
		numberFormat
	});
	expect(purityBuilt.errorGeometry).not.toBeNull();
	expect(purityBuilt.sampleGeometry).not.toBeNull();
	expect(purityBuilt.sampleReadout.series.map((s) => s.label)).toContain('Judge precision-weighted score');
	expect(purityBuilt.strataGeometry?.overlapping).toBe(false);
	expect(purityBuilt.strataRows).toHaveLength(2);
	expect(purityBuilt.strataDate).toBe('2026-12-09');

	// Tab 5 builders (Lifecycle & Runtime): distinct By run vs By day SVG geometry!
	const latencyRun = buildStageLatencyChart({
		calendar, view: byRun, lostDays: new Set(), frame: box, density: 6, numberFormat
	});
	const latencyDay = buildStageLatencyChart({
		calendar, view: byDay, lostDays: new Set(), frame: box, density: 6, numberFormat
	});
	expect(latencyRun.geometry).not.toBeNull();
	expect(latencyRun.peakSeconds).toBeCloseTo(0.615, 3);
	expect(latencyRun.peakDate).toBe('2026-12-13');
	expect(latencyRun.geometry?.axis.ticks.every((t) => !t.text.endsWith(' s'))).toBe(true);
	expect(latencyRun.geometry?.bars).toHaveLength(6); // 2 runs x 3 stages
	expect(latencyDay.geometry?.bars).toHaveLength(3); // 1 day x 3 stages

	const cacheRun = buildVectorCacheChart({
		calendar, view: byRun, lostDays: new Set(), frame: box, density: 6, numberFormat
	});
	const cacheDay = buildVectorCacheChart({
		calendar, view: byDay, lostDays: new Set(), frame: box, density: 6, numberFormat
	});
	expect(cacheRun.geometry?.bars).toHaveLength(4); // 2 runs x 2 series
	expect(cacheDay.geometry?.bars).toHaveLength(2); // 1 day x 2 series (summed: 32 cached + 32 fresh)
	expect(cacheDay.readout.series[0]?.values.at(-1)).toBe('32');

	const uuidRun = buildUuidLifecycleChart({
		calendar, view: byRun, lostDays: new Set(), frame: box, density: 6, numberFormat
	});
	const uuidDay = buildUuidLifecycleChart({
		calendar, view: byDay, lostDays: new Set(), frame: box, density: 6, numberFormat
	});
	expect(uuidRun.geometry?.columns).toHaveLength(11);
	expect(uuidDay.geometry?.columns).toHaveLength(10);
});

test('DateSeries renders distinct SVG marks for By run vs By day and clears guide labels away from right-edge data', async ({}, info) => {
	const compiled = serverCompiler(info.outputPath('cluster-svg'));
	const lib = (file: string) => pathToFileURL(resolve('src', 'lib', `${file}.ts`)).href;
	const rewrite: Rewrite[] = [
		['./dateSeries', lib('charts/d3/dateSeries')],
		['./empty', lib('charts/d3/empty')],
		['./ordered-colour', lib('charts/d3/ordered-colour')],
		['./EmptyState.svelte', './EmptyState.server.mjs'],
		['$lib/charts/d3/spread-paint', lib('charts/d3/spread-paint')],
		['$lib/charts/d3/model-rule', lib('charts/d3/model-rule')],
		['$lib/charts/readout', lib('charts/readout')],
		['$lib/charts/readout-hover', lib('charts/readout-hover')],
		['$lib/charts/round-bar-top', lib('charts/round-bar-top')],
		['$lib/components/ChartReadout.svelte', './ChartReadout.server.mjs']
	];
	await compiled('src/lib/charts/d3/EmptyState.svelte', 'EmptyState', []);
	await compiled('src/lib/components/ChartReadout.svelte', 'ChartReadout', rewrite);
	const modPath = await compiled('src/lib/charts/d3/DateSeries.svelte', 'DateSeries', rewrite);
	const DateSeries = (await import(pathToFileURL(modPath).href)).default;

	const runs = storyClusterRunReadings([
		{
			...withFold,
			date: '2026-12-15',
			observation_revision: 1,
			observed_at_utc: '2026-12-15T06:00:00.000Z',
			hubness_skewness_k10: 1.48,
			encode_elapsed_ms: 200,
			cluster_elapsed_ms: 400,
			verify_elapsed_ms: 100
		},
		{
			...withFold,
			date: '2026-12-15',
			observation_revision: 2,
			observed_at_utc: '2026-12-15T12:00:00.000Z',
			hubness_skewness_k10: 1.52,
			encode_elapsed_ms: 240,
			cluster_elapsed_ms: 900,
			verify_elapsed_ms: 150
		}
	])!;
	const calendar = ['2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15'];
	const box = frame(720, 220);
	const viewRun = deriveStoryClusterRunDayView({ runs, calendar, requestedGrain: 'run', plotWidth: 640 });
	const viewDay = deriveStoryClusterRunDayView({ runs, calendar, requestedGrain: 'day', plotWidth: 640 });

	const latencyRun = buildStageLatencyChart({ calendar, view: viewRun, lostDays: new Set(), frame: box, density: 4, numberFormat });
	const latencyDay = buildStageLatencyChart({ calendar, view: viewDay, lostDays: new Set(), frame: box, density: 4, numberFormat });

	const svgRun = renderConfigured(DateSeries, {
		props: {
			geometry: latencyRun.geometry,
			readout: latencyRun.readout,
			empty: { state: 'quiet', words: 'empty' },
			name: 'latency-run',
			label: 'Stage latency by run',
			width: box.width,
			height: box.height
		}
	}).body;
	const svgDay = renderConfigured(DateSeries, {
		props: {
			geometry: latencyDay.geometry,
			readout: latencyDay.readout,
			empty: { state: 'quiet', words: 'empty' },
			name: 'latency-day',
			label: 'Stage latency by day',
			width: box.width,
			height: box.height
		}
	}).body;

	expect(svgRun).toContain('data-series-slot="2026-12-15#rev-1"');
	expect(svgRun).toContain('data-series-slot="2026-12-15#rev-2"');
	expect(svgDay).not.toContain('data-series-slot=');
	expect(svgRun).not.toBe(svgDay);

	// Right-edge points on 2026-12-15 sit right on y=1.5 ("Neighbor crowding watch (1.5)"),
	// so the guide label flips to text-anchor="start" on the open left side!
	const crowding = buildSingleGeometryTrend({
		calendar,
		view: viewDay,
		lostDays: new Set(),
		frame: box,
		density: 4,
		numberFormat,
		label: 'Neighbor crowding',
		token: '--chart-measure',
		readValue: (r) => r.hubness_skewness_k10,
		nullReason: 'Fewer than 12 articles',
		minimumCeiling: 3.2,
		rules: [{ at: 1.5, label: 'Neighbor crowding watch (1.5)' }]
	});
	const crowdingSvg = renderConfigured(DateSeries, {
		props: {
			geometry: crowding.geometry,
			readout: crowding.readout,
			empty: { state: 'quiet', words: 'empty' },
			name: 'crowding',
			label: 'Neighbor crowding',
			width: box.width,
			height: box.height
		}
	}).body;
	expect(crowdingSvg).toMatch(/class="guide-label[^"]*"[^>]*text-anchor="start"/);
});
