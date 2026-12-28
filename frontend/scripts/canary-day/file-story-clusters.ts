/** Which receipt does the story-clusters ledger hold for one written day? */
import { resolve } from 'node:path';
import type { DigestDay } from '../../../packages/common-contracts/src/schemas/digest-day.schema';
import { STORY_CLUSTERS_ROW_VERSION } from '../../../packages/common-contracts/src/schemas/story-clusters-row.schema';
import { FIXTURE_SHA, fixtureWriter, sha256Hex } from './declare-canary-day';
import { fileLedgerWrites } from './run-canary-programs';

export function fileStoryClusters(state: string, day: DigestDay, digestBytes: Uint8Array): void {
	const run = day.runs.at(-1)!;
	if (run.run_id === null) throw new Error('The cluster receipt must name its delivery.');
	const folds = new Map<string, number>();
	for (const item of day.items) {
		if (item.same_story_as !== null) folds.set(item.same_story_as, (folds.get(item.same_story_as) ?? 0) + 1);
	}
	const published = day.items.length;
	const eligible = day.items.filter((item) => item.also_covered_by !== null).length;
	const folded = [...folds.values()].reduce((total, count) => total + count, 0);
	const groups = folds.size;
	const grouped = groups >= 1 ? 1 : null;
	fileLedgerWrites(resolve(state), [{
		ledger: 'story-clusters', covers: day.date, writer: fixtureWriter(run.run_id),
		rows: [{
			version: STORY_CLUSTERS_ROW_VERSION, date: day.date, observation_revision: 1, digest_revision: run.n,
			digest_sha256: sha256Hex(digestBytes), assembly_git_sha: FIXTURE_SHA, accepted_base: FIXTURE_SHA,
			source_delivery: run.run_id, recipe_sha256: FIXTURE_SHA.padEnd(64, '0'),
			items_published: published, items_grouping_eligible: eligible, items_folded: folded,
			groups_with_folds: groups, largest_group_size: groups > 0 ? Math.max(...folds.values()) + 1 : 0,
			active: { cutoff: day.generated_at, clusters: [] }, lifecycle: [],
			observed_at_utc: day.generated_at,
			multi_outlet_groups_today: groups, same_outlet_only_groups_today: 0,
			faithful_outlet_coverage_sum: folded + groups, total_outlet_coverage_sum: folded + groups,
			groups_with_earlier_outlets_36h: 0, items_linked_earlier_36h: 0,
			grouped_centroid_mean_cosine: grouped, worst_group_centroid_min_cosine: grouped,
			p10_group_centroid_min_cosine: grouped, boilerplate_collapsed_groups: 0,
			grouped_median_summary_words: groups >= 1 ? 20 : null,
			items_skipped_missing_time: 0, items_skipped_other: Math.max(0, published - eligible),
			merges_by_headline: folded, merges_by_singleton_cosine: 0, merges_by_centroid_guard: 0,
			merges_by_title_relax: 0, merges_vetoed_anchor: 0, merges_vetoed_same_outlet: 0,
			merges_vetoed_diameter: 0, merges_verified_same_event: 0, merges_rejected_different_event: 0,
			merges_deferred_stage2: 0, active_cluster_count: 0, lifecycle_merged_count: 0,
			lifecycle_expired_count: 0, encode_elapsed_ms: 0, cluster_elapsed_ms: 0, verify_elapsed_ms: 0,
			vector_cache_hits: 0, vector_cache_misses: 0
		}]
	}]);
}
