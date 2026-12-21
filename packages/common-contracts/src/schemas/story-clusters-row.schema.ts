/** Which digest accepted this active cluster state, lifecycle evidence, and clustering rollups? */
import { z } from "zod";
import {
  CommitShaSchema, CountSchema, FiniteSchema, NonNegativeSchema, PositiveCountSchema,
  RunIdSchema, Sha256Schema, reject,
} from "./primitives";
import { AccountingDaySchema, RecordedInstantSchema } from "./recorded-instant.schema";
import { AcceptedActiveSliceSchema, instantMicros, LifecycleChangeSchema } from "./story-cluster-identity.schema";

export const PREVIOUS_STORY_CLUSTERS_ROW_VERSION = "2026-12-07" as const;
export const STORY_CLUSTERS_ROW_VERSION = "2026-12-13" as const;
export const STORY_CLUSTERS_READ_VERSIONS = [
  PREVIOUS_STORY_CLUSTERS_ROW_VERSION,
  STORY_CLUSTERS_ROW_VERSION,
] as const;

const CosineScore = FiniteSchema.min(-1).max(1);
const nullableCount = CountSchema.nullable().default(null);
const nullableScore = CosineScore.nullable().default(null);
const nullableNonNegative = NonNegativeSchema.nullable().default(null);
const nullableFinite = FiniteSchema.nullable().default(null);

export const STORY_CLUSTERS_ROLLUP_KEYS = [
  "observed_at_utc",
  "multi_outlet_groups_today",
  "same_outlet_only_groups_today",
  "faithful_outlet_coverage_sum",
  "total_outlet_coverage_sum",
  "groups_with_earlier_outlets_36h",
  "items_linked_earlier_36h",
  "grouped_centroid_mean_cosine",
  "worst_group_centroid_min_cosine",
  "p10_group_centroid_min_cosine",
  "boilerplate_collapsed_groups",
  "grouped_median_summary_words",
  "silhouette_grouped",
  "silhouette_all",
  "davies_bouldin_index",
  "calinski_harabasz_index",
  "dbcv_index",
  "hubness_skewness_k10",
  "items_skipped_missing_time",
  "items_skipped_other",
  "merges_by_headline",
  "merges_by_singleton_cosine",
  "merges_by_centroid_guard",
  "merges_by_title_relax",
  "merges_vetoed_anchor",
  "merges_vetoed_same_outlet",
  "merges_vetoed_diameter",
  "merges_verified_same_event",
  "merges_rejected_different_event",
  "merges_deferred_stage2",
  "active_cluster_count",
  "lifecycle_merged_count",
  "lifecycle_expired_count",
  "encode_elapsed_ms",
  "cluster_elapsed_ms",
  "verify_elapsed_ms",
  "vector_cache_hits",
  "vector_cache_misses",
] as const;

const REQUIRED_CURRENT_NONNULL_KEYS = [
  "observed_at_utc",
  "multi_outlet_groups_today",
  "same_outlet_only_groups_today",
  "faithful_outlet_coverage_sum",
  "total_outlet_coverage_sum",
  "groups_with_earlier_outlets_36h",
  "items_linked_earlier_36h",
  "boilerplate_collapsed_groups",
  "items_skipped_missing_time",
  "items_skipped_other",
  "merges_by_headline",
  "merges_by_singleton_cosine",
  "merges_by_centroid_guard",
  "merges_by_title_relax",
  "merges_vetoed_anchor",
  "merges_vetoed_same_outlet",
  "merges_vetoed_diameter",
  "merges_verified_same_event",
  "merges_rejected_different_event",
  "merges_deferred_stage2",
  "active_cluster_count",
  "lifecycle_merged_count",
  "lifecycle_expired_count",
  "encode_elapsed_ms",
  "cluster_elapsed_ms",
  "verify_elapsed_ms",
  "vector_cache_hits",
  "vector_cache_misses",
] as const;

export const StoryClustersRollupSchema = z.strictObject({
  multi_outlet_groups_today: CountSchema,
  same_outlet_only_groups_today: CountSchema,
  faithful_outlet_coverage_sum: CountSchema,
  total_outlet_coverage_sum: CountSchema,
  groups_with_earlier_outlets_36h: CountSchema,
  items_linked_earlier_36h: CountSchema,
  grouped_centroid_mean_cosine: CosineScore.nullable(),
  worst_group_centroid_min_cosine: CosineScore.nullable(),
  p10_group_centroid_min_cosine: CosineScore.nullable(),
  boilerplate_collapsed_groups: CountSchema,
  grouped_median_summary_words: NonNegativeSchema.nullable(),
  silhouette_grouped: CosineScore.nullable(),
  silhouette_all: CosineScore.nullable(),
  davies_bouldin_index: NonNegativeSchema.nullable(),
  calinski_harabasz_index: NonNegativeSchema.nullable(),
  dbcv_index: CosineScore.nullable(),
  hubness_skewness_k10: FiniteSchema.nullable(),
  items_skipped_missing_time: CountSchema,
  items_skipped_other: CountSchema,
  merges_by_headline: CountSchema,
  merges_by_singleton_cosine: CountSchema,
  merges_by_centroid_guard: CountSchema,
  merges_by_title_relax: CountSchema,
  merges_vetoed_anchor: CountSchema,
  merges_vetoed_same_outlet: CountSchema,
  merges_vetoed_diameter: CountSchema,
  merges_verified_same_event: CountSchema,
  merges_rejected_different_event: CountSchema,
  merges_deferred_stage2: CountSchema,
  encode_elapsed_ms: NonNegativeSchema,
  cluster_elapsed_ms: NonNegativeSchema,
  verify_elapsed_ms: NonNegativeSchema,
  vector_cache_hits: CountSchema,
  vector_cache_misses: CountSchema,
});
export type StoryClustersRollup = z.infer<typeof StoryClustersRollupSchema>;

const storyClustersCells = z.strictObject({
  version: z.enum(STORY_CLUSTERS_READ_VERSIONS),
  date: AccountingDaySchema,
  observation_revision: PositiveCountSchema,
  digest_revision: PositiveCountSchema,
  digest_sha256: Sha256Schema,
  assembly_git_sha: CommitShaSchema,
  accepted_base: CommitShaSchema,
  source_delivery: RunIdSchema,
  recipe_sha256: Sha256Schema,
  items_published: CountSchema,
  items_grouping_eligible: CountSchema,
  items_folded: CountSchema,
  groups_with_folds: CountSchema,
  largest_group_size: CountSchema,
  active: AcceptedActiveSliceSchema,
  lifecycle: z.array(LifecycleChangeSchema),
  observed_at_utc: RecordedInstantSchema.nullable().default(null),
  multi_outlet_groups_today: nullableCount,
  same_outlet_only_groups_today: nullableCount,
  faithful_outlet_coverage_sum: nullableCount,
  total_outlet_coverage_sum: nullableCount,
  groups_with_earlier_outlets_36h: nullableCount,
  items_linked_earlier_36h: nullableCount,
  grouped_centroid_mean_cosine: nullableScore,
  worst_group_centroid_min_cosine: nullableScore,
  p10_group_centroid_min_cosine: nullableScore,
  boilerplate_collapsed_groups: nullableCount,
  grouped_median_summary_words: nullableNonNegative,
  silhouette_grouped: nullableScore,
  silhouette_all: nullableScore,
  davies_bouldin_index: nullableNonNegative,
  calinski_harabasz_index: nullableNonNegative,
  dbcv_index: nullableScore,
  hubness_skewness_k10: nullableFinite,
  items_skipped_missing_time: nullableCount,
  items_skipped_other: nullableCount,
  merges_by_headline: nullableCount,
  merges_by_singleton_cosine: nullableCount,
  merges_by_centroid_guard: nullableCount,
  merges_by_title_relax: nullableCount,
  merges_vetoed_anchor: nullableCount,
  merges_vetoed_same_outlet: nullableCount,
  merges_vetoed_diameter: nullableCount,
  merges_verified_same_event: nullableCount,
  merges_rejected_different_event: nullableCount,
  merges_deferred_stage2: nullableCount,
  active_cluster_count: nullableCount,
  lifecycle_merged_count: nullableCount,
  lifecycle_expired_count: nullableCount,
  encode_elapsed_ms: nullableNonNegative,
  cluster_elapsed_ms: nullableNonNegative,
  verify_elapsed_ms: nullableNonNegative,
  vector_cache_hits: nullableCount,
  vector_cache_misses: nullableCount,
});

export type StoryClustersRow = z.infer<typeof storyClustersCells>;

const COSINE_TOLERANCE = 1e-9;

function checkStoryClustersRow(row: StoryClustersRow, ctx: z.RefinementCtx): void {
  const { items_folded: folded, groups_with_folds: groups, largest_group_size: largest } = row;
  if (!(folded + groups <= row.items_grouping_eligible && row.items_grouping_eligible <= row.items_published)) {
    return reject(ctx, "folded and kept articles must fit the completed and published totals");
  }
  if (folded === 0) {
    if (groups !== 0 || largest !== 0) {
      return reject(ctx, "no folds means no group or largest group");
    }
  } else {
    const minLargest = 1 + Math.floor((folded + groups - 1) / groups);
    const maxLargest = folded - groups + 2;
    if (!(groups >= 1 && groups <= folded && largest >= minLargest && largest <= maxLargest)) {
      return reject(ctx, "the number and size of groups must fit the folded articles");
    }
  }
  if (row.active.cutoff.slice(0, 10) !== row.date) {
    return reject(ctx, "the trusted cutoff must fall on the observation's UTC date");
  }
  const active = new Map(row.active.clusters.map(cluster => [cluster.cluster_id, cluster]));
  for (const cluster of active.values()) {
    if (cluster.keys.some(key => !Sha256Schema.safeParse(key.canonical_key).success)) {
      return reject(ctx, "active canonical keys must be derived SHA-256 identities");
    }
  }
  const changes = new Map(row.lifecycle.map(change => [change.cluster_id, change]));
  if (changes.size !== row.lifecycle.length) {
    return reject(ctx, "each UUID has at most one settled lifecycle entry per date");
  }
  const cutoffMicros = instantMicros(row.active.cutoff);
  for (const change of row.lifecycle) {
    if (instantMicros(change.changed_at) > cutoffMicros) {
      return reject(ctx, "lifecycle cannot be future-dated");
    }
    const cluster = active.get(change.cluster_id);
    if ((change.state === "active") !== (cluster !== undefined)) {
      return reject(ctx, "lifecycle state must agree with active UUIDs");
    }
    if (cluster !== undefined
      && (change.last_report_at !== cluster.last_report_at || change.expires_at !== cluster.expires_at)) {
      return reject(ctx, "lifecycle clocks must agree with active evidence");
    }
    if (change.survivor_id !== null && !active.has(change.survivor_id)) {
      const survivor = changes.get(change.survivor_id);
      if (survivor === undefined || instantMicros(survivor.changed_at) < instantMicros(change.changed_at)) {
        return reject(ctx, "a merged survivor must be live or retired later in this row");
      }
    }
  }

  if (row.version === PREVIOUS_STORY_CLUSTERS_ROW_VERSION) {
    for (const key of STORY_CLUSTERS_ROLLUP_KEYS) {
      if (row[key] !== null) {
        return reject(ctx, "historical 2026-12-07 story-clusters rows cannot carry rollup columns", [key]);
      }
    }
    return;
  }

  for (const key of REQUIRED_CURRENT_NONNULL_KEYS) {
    if (row[key] === null) {
      return reject(ctx, `current story-clusters rows require ${key}`, [key]);
    }
  }

  const skippedMissing = row.items_skipped_missing_time!;
  const skippedOther = row.items_skipped_other!;
  if (row.items_grouping_eligible + skippedMissing + skippedOther !== row.items_published) {
    return reject(ctx, "completed and skipped digest articles must sum to items_published");
  }

  const multiOutlet = row.multi_outlet_groups_today!;
  const sameOutlet = row.same_outlet_only_groups_today!;
  const boilerplate = row.boilerplate_collapsed_groups!;
  const faithfulSum = row.faithful_outlet_coverage_sum!;
  const totalSum = row.total_outlet_coverage_sum!;
  if (multiOutlet + sameOutlet !== groups) {
    return reject(ctx, "multi-outlet and same-outlet group counts must sum to groups_with_folds");
  }
  if (boilerplate > groups) {
    return reject(ctx, "boilerplate_collapsed_groups cannot exceed groups_with_folds");
  }
  const groupedItems = folded + groups;
  if (faithfulSum > totalSum || totalSum > groupedItems) {
    return reject(ctx, "outlet coverage sums must nest within grouped digest articles");
  }
  if (groups === 0 && totalSum !== 0) {
    return reject(ctx, "no folded groups means zero outlet coverage sum");
  }
  if (groups >= 1 && totalSum < groups + multiOutlet) {
    return reject(ctx, "multi-outlet groups require at least two outlets per multi-outlet group");
  }

  const earlierGroups = row.groups_with_earlier_outlets_36h!;
  const earlierItems = row.items_linked_earlier_36h!;
  const distinctGroupsToday = row.items_grouping_eligible - folded;
  if (earlierGroups > distinctGroupsToday || earlierItems > row.items_grouping_eligible) {
    return reject(ctx, "earlier 36h coverage counts must fit today's assessed groups and articles");
  }
  if ((earlierGroups === 0) !== (earlierItems === 0) || earlierGroups > earlierItems) {
    return reject(ctx, "earlier 36h group and article counts must agree");
  }

  const hasGroups = groups >= 1;
  const groupMetrics = [
    row.grouped_centroid_mean_cosine,
    row.worst_group_centroid_min_cosine,
    row.p10_group_centroid_min_cosine,
    row.grouped_median_summary_words,
  ] as const;
  if (groupMetrics.some(metric => (metric !== null) !== hasGroups)) {
    return reject(ctx, "group cohesion and summary-word rollups are present iff groups_with_folds >= 1");
  }
  if (hasGroups) {
    const meanCos = row.grouped_centroid_mean_cosine!;
    const worstCos = row.worst_group_centroid_min_cosine!;
    const p10Cos = row.p10_group_centroid_min_cosine!;
    if (worstCos > p10Cos + COSINE_TOLERANCE || worstCos > meanCos + COSINE_TOLERANCE) {
      return reject(ctx, "worst_group_centroid_min_cosine cannot exceed p10 or mean group cosine");
    }
  }

  const mergedCount = row.lifecycle.filter(change => change.state === "merged").length;
  const expiredCount = row.lifecycle.filter(change => change.state === "expired").length;
  if (
    row.active_cluster_count !== row.active.clusters.length
    || row.lifecycle_merged_count !== mergedCount
    || row.lifecycle_expired_count !== expiredCount
  ) {
    reject(ctx, "cluster lifecycle rollup counts must match active and lifecycle evidence");
  }
}

export const StoryClustersRowSchema = storyClustersCells.superRefine(checkStoryClustersRow);
export const StoryClustersRowContract = {
  schema: StoryClustersRowSchema,
  schemaVersion: STORY_CLUSTERS_ROW_VERSION,
} as const;
export const StoryClustersRowReadContracts = [
  StoryClustersRowContract,
  { schema: StoryClustersRowSchema, schemaVersion: PREVIOUS_STORY_CLUSTERS_ROW_VERSION },
] as const;
