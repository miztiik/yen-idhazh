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
	buildCohesionCorridorChart,
	buildContinuitySkipsParts,
	buildCoverageVolumeChart,
	buildJudgePurityCharts,
	buildOutletMixParts,
	buildRecipeChangeRule,
	buildSilhouetteDbcvChart,
	buildStage2OutcomesChart,
	buildStageLatencyChart,
	buildTriggersVetoesParts,
	buildUuidLifecycleChart,
	buildVectorCacheChart,
	deriveStoryClusterRunDayView,
	parseDecisionStrataOutcomes,
	settleJudgePurityReadings
} from '../src/lib/console/model/story-cluster-charts';
import { resolveStoryClusterTab, STORY_CLUSTER_TABS } from '../src/lib/console/model/story-cluster-tabs';
import { frame } from '../src/lib/charts/frame';
import { committedFloor } from '../src/lib/server/config';
import { numberFormat } from './support/number-format';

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
	expect(byRun.effectiveGrain).toBe('run');
	expect(byRun.autoCollapsed).toBe(false);
	expect(byRun.items).toHaveLength(5);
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

	const box = frame(760, 220);
	const rule = buildRecipeChangeRule(byRun.settledDays);
	expect(rule).toMatchObject({
		note: null,
		changes: [{ date: '2026-12-07', kind: 'settings' }, { date: '2026-12-13', kind: 'settings' }]
	});

	// Tab 1 builders
	const cov = buildCoverageVolumeChart({
		calendar, view: byRun, lostDays: new Set(), frame: box, density: 6, numberFormat, rule
	});
	expect(cov.geometry).not.toBeNull();
	expect(buildOutletMixParts(byRun, null, numberFormat).geometry).not.toBeNull();
	expect(buildContinuitySkipsParts(byRun, null, numberFormat).geometry).not.toBeNull();

	// Tab 2 builders
	const coh = buildCohesionCorridorChart({
		calendar, view: byRun, lostDays: new Set(), frame: box, density: 6, numberFormat, rule, committedFloor: 0.85
	});
	expect(coh.geometry?.rules.map((r) => r.label)).toEqual(['Merge floor (0.85)']);
	expect(coh.readout.columns[0]).toContain('4 Dec');
	expect(
		buildSilhouetteDbcvChart({
			calendar, view: byRun, lostDays: new Set(), frame: box, density: 6, numberFormat, rule
		}).geometry
	).not.toBeNull();

	// Tab 3 builders
	expect(buildTriggersVetoesParts(byRun, null, numberFormat).geometry).not.toBeNull();
	expect(
		buildStage2OutcomesChart({
			calendar, view: byRun, lostDays: new Set(), frame: box, density: 6, numberFormat, rule
		}).geometry
	).not.toBeNull();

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
			date: '2026-12-13',
			run_id: '2026-12-13-1',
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
	const purityBuilt = buildJudgePurityCharts({
		calendar,
		readings: judgePurity,
		activeDate: '2026-12-13',
		frame: box,
		density: 6,
		numberFormat
	});
	expect(purityBuilt.errorGeometry).not.toBeNull();
	expect(purityBuilt.sampleGeometry).not.toBeNull();
	expect(purityBuilt.strataGeometry).not.toBeNull();
	expect(purityBuilt.strataRows).toHaveLength(2);

	// Tab 5 builders (Lifecycle & Runtime)
	const latency = buildStageLatencyChart({
		calendar, view: byRun, lostDays: new Set(), frame: box, density: 6, numberFormat, rule
	});
	expect(latency.geometry).not.toBeNull();
	expect(latency.peakSeconds).toBeCloseTo(0.615, 3);
	expect(
		buildVectorCacheChart({
			calendar, view: byRun, lostDays: new Set(), frame: box, density: 6, numberFormat, rule
		}).geometry
	).not.toBeNull();
	expect(
		buildUuidLifecycleChart({
			calendar, view: byRun, lostDays: new Set(), frame: box, density: 6, numberFormat, rule
		}).geometry
	).not.toBeNull();
});
