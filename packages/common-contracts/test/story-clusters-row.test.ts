/** Verify StoryClustersRow (2026-12-07 & 2026-12-13) and StoryGroupingRow invariants. */
import { describe, expect, test } from "bun:test";
import {
  CLUSTER_UUID_NAMESPACE,
  PREVIOUS_STORY_CLUSTERS_ROW_VERSION,
  STORY_CLUSTERS_ROW_VERSION,
  STORY_GROUPING_ROW_VERSION,
  StoryClustersRowSchema,
  StoryGroupingRowSchema,
} from "../src/index";
import { createHash } from "node:crypto";

const sha = (seed: string) => createHash("sha256").update(seed).digest("hex");
const commit = "a".repeat(40);
const clusterId = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

const legacyRow = {
  version: PREVIOUS_STORY_CLUSTERS_ROW_VERSION,
  date: "2026-12-07",
  observation_revision: 1,
  digest_revision: 1,
  digest_sha256: sha("digest-1"),
  assembly_git_sha: commit,
  accepted_base: "b".repeat(40),
  source_delivery: "2026-12-07-10",
  recipe_sha256: sha("recipe-1"),
  items_published: 12,
  items_grouping_eligible: 10,
  items_folded: 3,
  groups_with_folds: 2,
  largest_group_size: 3,
  active: {
    version: "2026-12-06" as const,
    cutoff: "2026-12-07T08:00:00Z",
    clusters: [
      {
        cluster_id: clusterId,
        keys: [{ canonical_key: sha("https://example.org/a"), first_accepted_at: "2026-12-07T08:00:00Z" }],
        last_report_at: "2026-12-07T08:00:00Z",
        expires_at: "2026-12-08T20:00:00Z",
      },
    ],
  },
  lifecycle: [
    {
      cluster_id: clusterId,
      state: "active" as const,
      changed_at: "2026-12-07T08:00:00Z",
      last_report_at: "2026-12-07T08:00:00Z",
      expires_at: "2026-12-08T20:00:00Z",
      survivor_id: null,
    },
  ],
};

const currentRow = {
  ...legacyRow,
  version: STORY_CLUSTERS_ROW_VERSION,
  date: "2026-12-13",
  source_delivery: "2026-12-13-1",
  active: {
    version: "2026-12-06" as const,
    cutoff: "2026-12-13T09:15:00Z",
    clusters: [
      {
        cluster_id: clusterId,
        keys: [{ canonical_key: sha("https://example.org/b"), first_accepted_at: "2026-12-13T09:15:00Z" }],
        last_report_at: "2026-12-13T09:15:00Z",
        expires_at: "2026-12-14T21:15:00Z",
      },
    ],
  },
  lifecycle: [
    {
      cluster_id: clusterId,
      state: "active" as const,
      changed_at: "2026-12-13T09:15:00Z",
      last_report_at: "2026-12-13T09:15:00Z",
      expires_at: "2026-12-14T21:15:00Z",
      survivor_id: null,
    },
  ],
  observed_at_utc: "2026-12-13T09:15:02.500Z",
  multi_outlet_groups_today: 1,
  same_outlet_only_groups_today: 1,
  faithful_outlet_coverage_sum: 3,
  total_outlet_coverage_sum: 3,
  groups_with_earlier_outlets_36h: 1,
  items_linked_earlier_36h: 2,
  grouped_centroid_mean_cosine: 0.91,
  worst_group_centroid_min_cosine: 0.86,
  p10_group_centroid_min_cosine: 0.87,
  boilerplate_collapsed_groups: 0,
  grouped_median_summary_words: 82.5,
  silhouette_grouped: 0.42,
  silhouette_all: 0.31,
  davies_bouldin_index: 0.88,
  calinski_harabasz_index: 19.4,
  dbcv_index: 0.24,
  hubness_skewness_k10: 0.65,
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
  merges_deferred_stage2: 0,
  active_cluster_count: 1,
  lifecycle_merged_count: 0,
  lifecycle_expired_count: 0,
  encode_elapsed_ms: 412.5,
  cluster_elapsed_ms: 14.25,
  verify_elapsed_ms: 198.75,
  vector_cache_hits: 14,
  vector_cache_misses: 6,
};

describe("StoryClustersRowSchema and StoryGroupingRowSchema", () => {
  test("reads 2026-12-07 legacy rows with null rollups and rejects rollup fields on 2026-12-07", () => {
    expect(CLUSTER_UUID_NAMESPACE).toBe("e5648834-5879-5ab4-93bb-10d94bb21d57");
    const parsed = StoryClustersRowSchema.parse(legacyRow);
    expect(parsed.observed_at_utc).toBeNull();
    expect(parsed.grouped_centroid_mean_cosine).toBeNull();
    expect(parsed.vector_cache_hits).toBeNull();
    expect(parsed.vector_cache_misses).toBeNull();

    expect(() =>
      StoryClustersRowSchema.parse({ ...legacyRow, encode_elapsed_ms: 10 }),
    ).toThrow(/historical 2026-12-07/);
  });

  test("validates 2026-12-13 rollup conservation, cohesion bounds, and lifecycle counts", () => {
    const parsed = StoryClustersRowSchema.parse(currentRow);
    expect(parsed.grouped_median_summary_words).toBe(82.5);
    expect(parsed.vector_cache_misses).toBe(6);

    // Skip conservation mismatch
    expect(() =>
      StoryClustersRowSchema.parse({ ...currentRow, items_skipped_other: 2 }),
    ).toThrow(/sum to items_published/);

    // Outlet partition mismatch
    expect(() =>
      StoryClustersRowSchema.parse({ ...currentRow, multi_outlet_groups_today: 2 }),
    ).toThrow(/sum to groups_with_folds/);

    // Cohesion ordering violation
    expect(() =>
      StoryClustersRowSchema.parse({
        ...currentRow,
        worst_group_centroid_min_cosine: 0.92,
        p10_group_centroid_min_cosine: 0.87,
      }),
    ).toThrow(/worst_group_centroid_min_cosine/);

    // Zero-fold day requires null group cohesion & median summary words
    const zeroFold = StoryClustersRowSchema.parse({
      ...currentRow,
      items_folded: 0,
      groups_with_folds: 0,
      largest_group_size: 0,
      multi_outlet_groups_today: 0,
      same_outlet_only_groups_today: 0,
      faithful_outlet_coverage_sum: 0,
      total_outlet_coverage_sum: 0,
      grouped_centroid_mean_cosine: null,
      worst_group_centroid_min_cosine: null,
      p10_group_centroid_min_cosine: null,
      grouped_median_summary_words: null,
    });
    expect(zeroFold.grouped_centroid_mean_cosine).toBeNull();
    expect(() =>
      StoryClustersRowSchema.parse({
        ...currentRow,
        items_folded: 0,
        groups_with_folds: 0,
        largest_group_size: 0,
        multi_outlet_groups_today: 0,
        same_outlet_only_groups_today: 0,
        faithful_outlet_coverage_sum: 0,
        total_outlet_coverage_sum: 0,
        grouped_centroid_mean_cosine: 0,
        worst_group_centroid_min_cosine: 0,
        p10_group_centroid_min_cosine: 0,
        grouped_median_summary_words: 0,
      }),
    ).toThrow(/iff groups_with_folds >= 1/);
  });

  test("validates StoryGroupingRow retired counts and calendar dates", () => {
    const parsed = StoryGroupingRowSchema.parse({
      date: "2026-12-04",
      observation_revision: 1,
      digest_revision: 2,
      digest_sha256: sha("digest-g"),
      assembly_git_sha: commit,
      algorithm: "guarded-centroid",
      algorithm_version: "2026-12-04",
      grouping_config_sha256: sha("cfg"),
      title_vector_status: "built",
      items_published: 15,
      items_grouping_eligible: 12,
      items_folded: 4,
      groups_with_folds: 2,
      largest_group_size: 3,
    });
    expect(parsed.version).toBe(STORY_GROUPING_ROW_VERSION);
    expect(() =>
      StoryGroupingRowSchema.parse({
        ...parsed,
        algorithm_version: "2026-02-30",
      }),
    ).toThrow(/algorithm_version/);
  });
});
