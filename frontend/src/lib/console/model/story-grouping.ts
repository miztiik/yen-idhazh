/** What do the accepted grouping and clustering observations say about the selected UTC window? */
import type { Row } from '../../data/ledger';
import { isDay } from '../../data/slice-shapes';

const COUNT_FIELDS = [
	'items_published', 'items_grouping_eligible', 'items_folded', 'groups_with_folds', 'largest_group_size'
] as const;

type CountField = (typeof COUNT_FIELDS)[number];

export const RETIRED_STORY_GROUPING_START = '2026-12-04';
export const RETIRED_STORY_GROUPING_END = '2026-12-07';

export interface GroupingReading extends Record<CountField, number> {
	readonly date: string;
	readonly recipe_sha256: string;
	readonly observation_revision: number | null;
	readonly digest_revision: number | null;
	readonly source_delivery: string | null;
	readonly observed_at_utc: string | null;
	readonly from_legacy_grouping: boolean;
	readonly multi_outlet_groups_today: number | null;
	readonly same_outlet_only_groups_today: number | null;
	readonly faithful_outlet_coverage_sum: number | null;
	readonly total_outlet_coverage_sum: number | null;
	readonly groups_with_earlier_outlets_36h: number | null;
	readonly items_linked_earlier_36h: number | null;
	readonly grouped_centroid_mean_cosine: number | null;
	readonly worst_group_centroid_min_cosine: number | null;
	readonly p10_group_centroid_min_cosine: number | null;
	readonly boilerplate_collapsed_groups: number | null;
	readonly grouped_median_summary_words: number | null;
	readonly silhouette_grouped: number | null;
	readonly silhouette_all: number | null;
	readonly davies_bouldin_index: number | null;
	readonly calinski_harabasz_index: number | null;
	readonly dbcv_index: number | null;
	readonly hubness_skewness_k10: number | null;
	readonly items_skipped_missing_time: number | null;
	readonly items_skipped_other: number | null;
	readonly merges_by_headline: number | null;
	readonly merges_by_singleton_cosine: number | null;
	readonly merges_by_centroid_guard: number | null;
	readonly merges_by_title_relax: number | null;
	readonly merges_vetoed_anchor: number | null;
	readonly merges_vetoed_same_outlet: number | null;
	readonly merges_vetoed_diameter: number | null;
	readonly merges_verified_same_event: number | null;
	readonly merges_rejected_different_event: number | null;
	readonly merges_deferred_stage2: number | null;
	readonly active_cluster_count: number | null;
	readonly lifecycle_merged_count: number | null;
	readonly lifecycle_expired_count: number | null;
	readonly encode_elapsed_ms: number | null;
	readonly cluster_elapsed_ms: number | null;
	readonly verify_elapsed_ms: number | null;
	readonly vector_cache_hits: number | null;
	readonly vector_cache_misses: number | null;
}

const SHA256_RE = /^[a-f0-9]{64}$/;

function optionalSafeInt(value: unknown, min = 0): number | null | 'invalid' {
	if (value === null || value === undefined) return null;
	if (typeof value === 'number' && Number.isSafeInteger(value) && value >= min) return value;
	return 'invalid';
}

function optionalFinite(value: unknown, min?: number, max?: number): number | null | 'invalid' {
	if (value === null || value === undefined) return null;
	if (typeof value !== 'number' || !Number.isFinite(value)) return 'invalid';
	if (min !== undefined && value < min) return 'invalid';
	if (max !== undefined && value > max) return 'invalid';
	return value;
}

function optionalText(value: unknown): string | null | 'invalid' {
	if (value === null || value === undefined) return null;
	return typeof value === 'string' && value.length > 0 ? value : 'invalid';
}

function validFoldCounts(
	published: number,
	eligible: number,
	folded: number,
	groups: number,
	largest: number
): boolean {
	if (folded + groups > eligible || eligible > published) return false;
	if (folded === 0) return groups === 0 && largest === 0;
	return (
		groups >= 1 &&
		groups <= folded &&
		largest >= 1 + Math.ceil(folded / groups) &&
		largest <= folded - groups + 2
	);
}

function parseClusterObservation(row: Row, legacyGrouping: boolean): GroupingReading | null {
	if (!isDay(row.date)) return null;
	const shaRaw = legacyGrouping ? row.grouping_config_sha256 : row.recipe_sha256;
	if (typeof shaRaw !== 'string' || !SHA256_RE.test(shaRaw)) return null;
	for (const field of COUNT_FIELDS) {
		const value = row[field];
		if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return null;
	}
	const published = row.items_published as number;
	const eligible = row.items_grouping_eligible as number;
	const folded = row.items_folded as number;
	const groups = row.groups_with_folds as number;
	const largest = row.largest_group_size as number;
	if (!validFoldCounts(published, eligible, folded, groups, largest)) return null;

	const observationRev = optionalSafeInt(row.observation_revision, 1);
	const digestRev = optionalSafeInt(row.digest_revision, 1);
	const sourceDelivery = optionalText(row.source_delivery);
	const observedAt = optionalText(row.observed_at_utc);
	if (
		observationRev === 'invalid' ||
		digestRev === 'invalid' ||
		sourceDelivery === 'invalid' ||
		observedAt === 'invalid'
	) return null;

	if (legacyGrouping) {
		return {
			date: row.date,
			recipe_sha256: shaRaw,
			observation_revision: observationRev,
			digest_revision: digestRev,
			source_delivery: null,
			observed_at_utc: null,
			from_legacy_grouping: true,
			items_published: published,
			items_grouping_eligible: eligible,
			items_folded: folded,
			groups_with_folds: groups,
			largest_group_size: largest,
			multi_outlet_groups_today: null,
			same_outlet_only_groups_today: null,
			faithful_outlet_coverage_sum: null,
			total_outlet_coverage_sum: null,
			groups_with_earlier_outlets_36h: null,
			items_linked_earlier_36h: null,
			grouped_centroid_mean_cosine: null,
			worst_group_centroid_min_cosine: null,
			p10_group_centroid_min_cosine: null,
			boilerplate_collapsed_groups: null,
			grouped_median_summary_words: null,
			silhouette_grouped: null,
			silhouette_all: null,
			davies_bouldin_index: null,
			calinski_harabasz_index: null,
			dbcv_index: null,
			hubness_skewness_k10: null,
			items_skipped_missing_time: null,
			items_skipped_other: null,
			merges_by_headline: null,
			merges_by_singleton_cosine: null,
			merges_by_centroid_guard: null,
			merges_by_title_relax: null,
			merges_vetoed_anchor: null,
			merges_vetoed_same_outlet: null,
			merges_vetoed_diameter: null,
			merges_verified_same_event: null,
			merges_rejected_different_event: null,
			merges_deferred_stage2: null,
			active_cluster_count: null,
			lifecycle_merged_count: null,
			lifecycle_expired_count: null,
			encode_elapsed_ms: null,
			cluster_elapsed_ms: null,
			verify_elapsed_ms: null,
			vector_cache_hits: null,
			vector_cache_misses: null
		};
	}

	const multiOutlet = optionalSafeInt(row.multi_outlet_groups_today);
	const sameOutlet = optionalSafeInt(row.same_outlet_only_groups_today);
	const faithfulSum = optionalSafeInt(row.faithful_outlet_coverage_sum);
	const totalSum = optionalSafeInt(row.total_outlet_coverage_sum);
	const earlierGroups = optionalSafeInt(row.groups_with_earlier_outlets_36h);
	const earlierItems = optionalSafeInt(row.items_linked_earlier_36h);
	const meanCosine = optionalFinite(row.grouped_centroid_mean_cosine, -1, 1);
	const worstCosine = optionalFinite(row.worst_group_centroid_min_cosine, -1, 1);
	const p10Cosine = optionalFinite(row.p10_group_centroid_min_cosine, -1, 1);
	const boilerplate = optionalSafeInt(row.boilerplate_collapsed_groups);
	const medianWords = optionalFinite(row.grouped_median_summary_words, 0);
	const silGrouped = optionalFinite(row.silhouette_grouped, -1, 1);
	const silAll = optionalFinite(row.silhouette_all, -1, 1);
	const dbi = optionalFinite(row.davies_bouldin_index, 0);
	const chi = optionalFinite(row.calinski_harabasz_index, 0);
	const dbcv = optionalFinite(row.dbcv_index, -1, 1);
	const hubness = optionalFinite(row.hubness_skewness_k10);
	const skippedTime = optionalSafeInt(row.items_skipped_missing_time);
	const skippedOther = optionalSafeInt(row.items_skipped_other);
	const mHeadline = optionalSafeInt(row.merges_by_headline);
	const mSingleton = optionalSafeInt(row.merges_by_singleton_cosine);
	const mCentroid = optionalSafeInt(row.merges_by_centroid_guard);
	const mTitle = optionalSafeInt(row.merges_by_title_relax);
	const vAnchor = optionalSafeInt(row.merges_vetoed_anchor);
	const vOutlet = optionalSafeInt(row.merges_vetoed_same_outlet);
	const vDiameter = optionalSafeInt(row.merges_vetoed_diameter);
	const s2Same = optionalSafeInt(row.merges_verified_same_event);
	const s2Diff = optionalSafeInt(row.merges_rejected_different_event);
	const s2Defer = optionalSafeInt(row.merges_deferred_stage2);
	const activeCount = optionalSafeInt(row.active_cluster_count);
	const mergedCount = optionalSafeInt(row.lifecycle_merged_count);
	const expiredCount = optionalSafeInt(row.lifecycle_expired_count);
	const encodeMs = optionalFinite(row.encode_elapsed_ms, 0);
	const clusterMs = optionalFinite(row.cluster_elapsed_ms, 0);
	const verifyMs = optionalFinite(row.verify_elapsed_ms, 0);
	const cacheHits = optionalSafeInt(row.vector_cache_hits);
	const cacheMisses = optionalSafeInt(row.vector_cache_misses);

	const checked = [
		multiOutlet, sameOutlet, faithfulSum, totalSum, earlierGroups, earlierItems,
		meanCosine, worstCosine, p10Cosine, boilerplate, medianWords,
		silGrouped, silAll, dbi, chi, dbcv, hubness, skippedTime, skippedOther,
		mHeadline, mSingleton, mCentroid, mTitle, vAnchor, vOutlet, vDiameter,
		s2Same, s2Diff, s2Defer, activeCount, mergedCount, expiredCount,
		encodeMs, clusterMs, verifyMs, cacheHits, cacheMisses
	];
	if (checked.includes('invalid')) return null;

	return {
		date: row.date,
		recipe_sha256: shaRaw,
		observation_revision: observationRev,
		digest_revision: digestRev,
		source_delivery: sourceDelivery,
		observed_at_utc: observedAt,
		from_legacy_grouping: false,
		items_published: published,
		items_grouping_eligible: eligible,
		items_folded: folded,
		groups_with_folds: groups,
		largest_group_size: largest,
		multi_outlet_groups_today: multiOutlet as number | null,
		same_outlet_only_groups_today: sameOutlet as number | null,
		faithful_outlet_coverage_sum: faithfulSum as number | null,
		total_outlet_coverage_sum: totalSum as number | null,
		groups_with_earlier_outlets_36h: earlierGroups as number | null,
		items_linked_earlier_36h: earlierItems as number | null,
		grouped_centroid_mean_cosine: meanCosine as number | null,
		worst_group_centroid_min_cosine: worstCosine as number | null,
		p10_group_centroid_min_cosine: p10Cosine as number | null,
		boilerplate_collapsed_groups: boilerplate as number | null,
		grouped_median_summary_words: medianWords as number | null,
		silhouette_grouped: silGrouped as number | null,
		silhouette_all: silAll as number | null,
		davies_bouldin_index: dbi as number | null,
		calinski_harabasz_index: chi as number | null,
		dbcv_index: dbcv as number | null,
		hubness_skewness_k10: hubness as number | null,
		items_skipped_missing_time: skippedTime as number | null,
		items_skipped_other: skippedOther as number | null,
		merges_by_headline: mHeadline as number | null,
		merges_by_singleton_cosine: mSingleton as number | null,
		merges_by_centroid_guard: mCentroid as number | null,
		merges_by_title_relax: mTitle as number | null,
		merges_vetoed_anchor: vAnchor as number | null,
		merges_vetoed_same_outlet: vOutlet as number | null,
		merges_vetoed_diameter: vDiameter as number | null,
		merges_verified_same_event: s2Same as number | null,
		merges_rejected_different_event: s2Diff as number | null,
		merges_deferred_stage2: s2Defer as number | null,
		active_cluster_count: activeCount as number | null,
		lifecycle_merged_count: mergedCount as number | null,
		lifecycle_expired_count: expiredCount as number | null,
		encode_elapsed_ms: encodeMs as number | null,
		cluster_elapsed_ms: clusterMs as number | null,
		verify_elapsed_ms: verifyMs as number | null,
		vector_cache_hits: cacheHits as number | null,
		vector_cache_misses: cacheMisses as number | null
	};
}

function collectRunReadings(rows: readonly Row[], legacyGrouping: boolean): GroupingReading[] | null {
	const seenKeys = new Set<string>();
	const unrevisedDates = new Set<string>();
	const revisedDates = new Set<string>();
	const parsed: GroupingReading[] = [];

	for (const row of rows) {
		const reading = parseClusterObservation(row, legacyGrouping);
		if (reading === null) return null;
		if (reading.observation_revision === null) {
			if (unrevisedDates.has(reading.date) || revisedDates.has(reading.date)) return null;
			unrevisedDates.add(reading.date);
		} else {
			if (unrevisedDates.has(reading.date)) return null;
			const key = `${reading.date}:${reading.observation_revision}`;
			if (seenKeys.has(key)) return null;
			seenKeys.add(key);
			revisedDates.add(reading.date);
		}
		parsed.push(reading);
	}
	return parsed.sort((left, right) =>
		left.date.localeCompare(right.date) ||
		(left.observation_revision ?? 1) - (right.observation_revision ?? 1)
	);
}

function settleLatestPerDay(runs: readonly GroupingReading[]): GroupingReading[] {
	const byDay = new Map<string, GroupingReading>();
	for (const reading of runs) {
		const prev = byDay.get(reading.date);
		if (prev === undefined || (reading.observation_revision ?? 1) > (prev.observation_revision ?? 1)) {
			byDay.set(reading.date, reading);
		}
	}
	return [...byDay.values()].sort((one, other) => one.date.localeCompare(other.date));
}

export function storyClusterRunReadings(rows: readonly Row[]): GroupingReading[] | null {
	return collectRunReadings(rows, false);
}

export function groupingReadings(rows: readonly Row[]): GroupingReading[] | null {
	const runs = storyClusterRunReadings(rows);
	return runs === null ? null : settleLatestPerDay(runs);
}

export function storyGroupingReadings(rows: readonly Row[]): GroupingReading[] | null {
	const runs = collectRunReadings(rows, true);
	return runs === null ? null : settleLatestPerDay(runs);
}

/** Bridge retired story-grouping (2026-12-04..2026-12-07) only onto dates lacking story-clusters. */
export function bridgeGroupingRuns(
	clusterRuns: readonly GroupingReading[],
	legacyDays: readonly GroupingReading[]
): GroupingReading[] {
	const clusterDates = new Set(clusterRuns.map((row) => row.date));
	const bridged = [
		...legacyDays.filter(
			(row) =>
				row.date >= RETIRED_STORY_GROUPING_START &&
				row.date <= RETIRED_STORY_GROUPING_END &&
				!clusterDates.has(row.date)
		),
		...clusterRuns
	];
	return bridged.sort((left, right) =>
		left.date.localeCompare(right.date) ||
		(left.observation_revision ?? 1) - (right.observation_revision ?? 1)
	);
}

export function settleBridgedDays(runs: readonly GroupingReading[]): GroupingReading[] {
	return settleLatestPerDay(runs);
}

export function groupedArticles(row: Pick<GroupingReading, 'items_folded' | 'groups_with_folds'>): number {
	return row.items_folded + row.groups_with_folds;
}

export function groupingDays(rows: readonly GroupingReading[], dates: readonly string[]) {
	const byDay = new Map(rows.map((row) => [row.date, row]));
	return dates.map((date) => {
		const row = byDay.get(date);
		const measured = row !== undefined && row.items_grouping_eligible > 0 ? row : null;
		return {
			date, published: row?.items_published ?? null, assessed: row?.items_grouping_eligible ?? null,
			grouped: measured === null ? null : groupedArticles(measured),
			groups: measured?.groups_with_folds ?? null, largest: measured?.largest_group_size ?? null
		};
	});
}

export function summarizeGrouping(rows: readonly GroupingReading[]) {
	let grouped = 0, assessed = 0, published = 0;
	let largest: GroupingReading | null = null;
	for (const row of rows) {
		grouped += groupedArticles(row);
		assessed += row.items_grouping_eligible;
		published += row.items_published;
		if (row.largest_group_size > 0 && (largest === null ||
			row.largest_group_size > largest.largest_group_size ||
			(row.largest_group_size === largest.largest_group_size && row.date > largest.date))) largest = row;
	}
	return { grouped, assessed, published, largest, share: assessed > 0 ? grouped / assessed : null };
}
