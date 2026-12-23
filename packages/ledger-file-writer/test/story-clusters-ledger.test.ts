/** Verify fail-closed story-clusters Parquet persistence, draft reuse, and lifecycle/compact checks. */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import {
  CLUSTER_UUID_NAMESPACE,
  COMPACT_INDEX_VERSION,
  PREVIOUS_STORY_CLUSTERS_ROW_VERSION,
  StoryClustersRowSchema,
} from "@idhazh/common-contracts";
import {
  acceptedStoryClusterDays,
  createUuidV5,
  persistCompactLedger,
  readAcceptedStoryClusters,
  readLedgerParquetEnvelope,
  readStoryClusterRevisions,
  recordStoryClustersObservation,
} from "../src/index";

const REPO_CONFIG_DIR = resolve(import.meta.dir, "../../../config");
const scratchDirs: string[] = [];

async function makeScratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "story-clusters-ledger-"));
  scratchDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (scratchDirs.length > 0) {
    await rm(scratchDirs.pop()!, { recursive: true, force: true });
  }
});

const sha = (seed: string) => createHash("sha256").update(seed).digest("hex");

function buildDigest(date: string, revision: number, items: { item_id: string; same_story_as: string | null }[] = []) {
  const at = `${date}T08:00:00Z`;
  const day = {
    version: "2026-12-03",
    date,
    generated_at: at,
    partial: false,
    items_planned: items.length,
    items_failed: 0,
    runs: Array.from({ length: revision }, (_, idx) => ({
      n: idx + 1,
      run_id: `${date}-${idx + 1}`,
      at,
      items_added: idx === 0 ? items.length : 0,
      completed_at: at,
    })),
    verticals: [],
    items,
  };
  return { day, digestJson: JSON.stringify(day) };
}

function writer(runId: string, attempt = 1) {
  return {
    run_id: runId,
    attempt,
    job: "assemble" as const,
    shard: 0,
    producer: "idhazh.stages.assemble",
    git_sha: "a".repeat(40),
    pipeline_name: null,
    task_name: null,
  };
}

describe("story-clusters-ledger", () => {
  test("computes accepted retention window from onboarding and yearly keep policy", async () => {
    expect(await acceptedStoryClusterDays("2026-12-06", REPO_CONFIG_DIR)).toEqual([]);
    const end2029 = await acceptedStoryClusterDays("2029-12-31", REPO_CONFIG_DIR);
    expect([end2029[0], end2029.at(-1)]).toEqual(["2026-12-07", "2029-12-31"]);
    const start2030 = await acceptedStoryClusterDays("2030-01-01", REPO_CONFIG_DIR);
    expect([start2030[0], start2030.at(-1)]).toEqual(["2027-01-01", "2030-01-01"]);
  });

  test("writes Parquet with TypeScript provenance, reuses identical drafts across wall-clocks, and detects conflicts", async () => {
    const root = await makeScratch();
    const stateDir = join(root, "state");
    const clusterId = createUuidV5(CLUSTER_UUID_NAMESPACE, "cluster-alpha");
    const cutoff = "2026-12-13T08:00:00Z";
    const expires = "2026-12-14T20:00:00Z";
    const items = [
      { item_id: "world-01", same_story_as: null },
      { item_id: "world-02", same_story_as: "world-01" },
    ];
    const { day, digestJson } = buildDigest("2026-12-13", 1, items);
    const candidate = {
      version: "2026-12-06" as const,
      accepted_base: "b".repeat(40),
      source_delivery: "2026-12-13-1",
      cutoff,
      admitted_fresh_keys: [sha("https://example.org/1")],
      groups: [{ canonical_keys: [sha("https://example.org/1")], cluster_id: clusterId }],
      active: {
        version: "2026-12-06" as const,
        cutoff,
        clusters: [
          {
            cluster_id: clusterId,
            keys: [{ canonical_key: sha("https://example.org/1"), first_accepted_at: cutoff }],
            last_report_at: cutoff,
            expires_at: expires,
          },
        ],
      },
      lifecycle: [
        {
          cluster_id: clusterId,
          state: "active" as const,
          changed_at: cutoff,
          last_report_at: cutoff,
          expires_at: expires,
          survivor_id: null,
        },
      ],
    };

    const rollup = {
      multi_outlet_groups_today: 1,
      same_outlet_only_groups_today: 0,
      faithful_outlet_coverage_sum: 2,
      total_outlet_coverage_sum: 2,
      groups_with_earlier_outlets_36h: 0,
      items_linked_earlier_36h: 0,
      grouped_centroid_mean_cosine: 0.91,
      worst_group_centroid_min_cosine: 0.87,
      p10_group_centroid_min_cosine: 0.87,
      boilerplate_collapsed_groups: 0,
      grouped_median_summary_words: 64,
      silhouette_grouped: 0.35,
      silhouette_all: 0.35,
      davies_bouldin_index: null,
      calinski_harabasz_index: null,
      dbcv_index: null,
      hubness_skewness_k10: null,
      items_skipped_missing_time: 0,
      items_skipped_other: 0,
      merges_by_headline: 0,
      merges_by_singleton_cosine: 1,
      merges_by_centroid_guard: 0,
      merges_by_title_relax: 0,
      merges_vetoed_anchor: 2,
      merges_vetoed_same_outlet: 1,
      merges_vetoed_diameter: 0,
      merges_verified_same_event: 1,
      merges_rejected_different_event: 0,
      merges_deferred_stage2: 0,
      encode_elapsed_ms: 120.5,
      cluster_elapsed_ms: 4.2,
      verify_elapsed_ms: 35.1,
      vector_cache_hits: 2,
      vector_cache_misses: 2,
    };

    const first = await recordStoryClustersObservation({
      stateDir,
      configDir: REPO_CONFIG_DIR,
      day,
      digestJson,
      candidate,
      previous: null,
      recipeSha256: sha("recipe"),
      identity: writer("2026-12-13-42"),
      maxLifecycleEntries: 10,
      completedItemIds: ["world-01", "world-02"],
      rollup,
      observedAtUtc: "2026-12-13T08:00:01.100Z",
    });
    expect(first.status).toBe("written");
    if (first.status !== "written") throw new Error("expected written");
    const envelope = readLedgerParquetEnvelope(
      await Bun.file(first.path).bytes(),
      msg => new Error(msg),
    );
    expect(envelope.writer).toBe("idhazh_typescript.ledger.parquet");

    // Reusing draft with different observedAtUtc and elapsed_ms keeps exact bytes.
    const reused = await recordStoryClustersObservation({
      stateDir,
      configDir: REPO_CONFIG_DIR,
      day,
      digestJson,
      candidate,
      previous: null,
      recipeSha256: sha("recipe"),
      identity: writer("2026-12-13-42"),
      maxLifecycleEntries: 10,
      completedItemIds: ["world-01", "world-02"],
      rollup: { ...rollup, encode_elapsed_ms: 999.9, vector_cache_hits: 4, vector_cache_misses: 0 },
      observedAtUtc: "2026-12-13T08:05:00.000Z",
      reuseDraft: true,
    });
    expect(reused.status).toBe("reused");
    expect(reused.path).toBe(first.path);
    expect(reused.sha256).toBe(first.sha256);

    const accepted = await readAcceptedStoryClusters(stateDir, "2026-12-13", REPO_CONFIG_DIR);
    expect(accepted).not.toBeNull();
    expect(accepted?.multi_outlet_groups_today).toBe(1);
    expect(accepted?.merges_vetoed_anchor).toBe(2);

    // Changing accepted_base writes a second file at revision 1, triggering fail-closed conflict detection.
    const conflicting = await recordStoryClustersObservation({
      stateDir,
      configDir: REPO_CONFIG_DIR,
      day,
      digestJson,
      candidate: { ...candidate, accepted_base: "d".repeat(40) },
      previous: null,
      recipeSha256: sha("recipe"),
      identity: writer("2026-12-13-42"),
      maxLifecycleEntries: 10,
      completedItemIds: ["world-01", "world-02"],
      rollup,
      observedAtUtc: "2026-12-13T08:06:00.000Z",
      reuseDraft: true,
    });
    expect(conflicting.status).toBe("written");
    expect(conflicting.path).not.toBe(first.path);
    await expect(readAcceptedStoryClusters(stateDir, "2026-12-13", REPO_CONFIG_DIR)).rejects.toThrow(
      /conflicting observations/,
    );
  });

  test("enforces N2 fail-closed checks on revisions, folds, compact indexes and files, late raw evidence, and historical 2026-12-07 files", async () => {
    const root = await makeScratch();
    const stateDir = join(root, "state");
    const cutoff = "2026-12-08T10:00:00Z";
    const legacyRow = StoryClustersRowSchema.parse({
      version: PREVIOUS_STORY_CLUSTERS_ROW_VERSION,
      date: "2026-12-08",
      observation_revision: 1,
      digest_revision: 2,
      digest_sha256: sha("legacy-digest"),
      assembly_git_sha: "a".repeat(40),
      accepted_base: "b".repeat(40),
      source_delivery: "2026-12-08-2",
      recipe_sha256: sha("recipe"),
      items_published: 5,
      items_grouping_eligible: 5,
      items_folded: 0,
      groups_with_folds: 0,
      largest_group_size: 0,
      active: { version: "2026-12-06", cutoff, clusters: [] },
      lifecycle: [],
    });

    const compactResult = await persistCompactLedger({
      ledger: "story-clusters",
      registryEntry: {
        name: "story-clusters",
        family: "story-clusters",
        lifecycle_status: "active",
        grain: "raw-and-compact",
        prefix: ["story-clusters"],
      },
      rowContract: { schema: StoryClustersRowSchema, schemaVersion: PREVIOUS_STORY_CLUSTERS_ROW_VERSION },
      rows: [
        {
          identity: {
            ledger: "story-clusters",
            covers: "2026-12-08",
            unit_id: "7c9e6679-7425-50de-944b-e07fc1f90ae7",
            run_id: "2026-12-08-2",
            attempt: 1,
            job: "assemble",
            shard: 0,
            pipeline_name: null,
            task_name: null,
          },
          row: legacyRow,
        },
      ],
      outputRoot: stateDir,
      period: { tier: "compact", period: "daily", covers: "2026-12-08", builtFrom: 1 },
      writerContext: writer("2026-12-09-1"),
      ledgerSettings: { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" },
    });
    expect(compactResult.status).toBe("written");
    if (compactResult.status !== "written") throw new Error("expected compact file");
    const compactBytes = await Bun.file(join(stateDir, ...compactResult.files[0]!.path.split("/"))).bytes();
    const compactSha = createHash("sha256").update(compactBytes).digest("hex");

    const indexDir = join(stateDir, "compact", "story-clusters", "index");
    await mkdir(indexDir, { recursive: true });
    await writeFile(
      join(indexDir, "daily.json"),
      JSON.stringify({
        version: COMPACT_INDEX_VERSION,
        ledger: "story-clusters",
        period: "daily",
        entries: [{
          covers: "2026-12-08",
          state: "packed",
          rows: 1,
          bytes: compactBytes.byteLength,
          file_sha256: compactSha,
          set_aside: 0,
          lost_days: [],
        }],
        coverage: [],
      }),
    );

    // Incomplete compact indexes (only daily.json exists, missing monthly/yearly) must fail closed.
    await expect(readAcceptedStoryClusters(stateDir, "2026-12-08", REPO_CONFIG_DIR)).rejects.toThrow(
      /compact indexes are incomplete/,
    );

    for (const period of ["monthly", "yearly"] as const) {
      await writeFile(
        join(indexDir, `${period}.json`),
        JSON.stringify({ version: COMPACT_INDEX_VERSION, ledger: "story-clusters", period, entries: [], coverage: [] }),
      );
    }

    const loadedLegacy = await readAcceptedStoryClusters(stateDir, "2026-12-08", REPO_CONFIG_DIR);
    expect(loadedLegacy).not.toBeNull();
    expect(loadedLegacy?.version).toBe(PREVIOUS_STORY_CLUSTERS_ROW_VERSION);
    expect(loadedLegacy?.observed_at_utc).toBeNull();

    // Revision rollback refusal
    const { day: rollbackDay, digestJson: rollbackJson } = buildDigest("2026-12-08", 1);
    await expect(
      recordStoryClustersObservation({
        stateDir,
        configDir: REPO_CONFIG_DIR,
        day: rollbackDay,
        digestJson: rollbackJson,
        candidate: {
          version: "2026-12-06",
          accepted_base: "b".repeat(40),
          source_delivery: "2026-12-08-1",
          cutoff: "2026-12-08T11:00:00Z",
          admitted_fresh_keys: [],
          groups: [],
          active: { version: "2026-12-06", cutoff: "2026-12-08T11:00:00Z", clusters: [] },
          lifecycle: [],
        },
        previous: loadedLegacy,
        recipeSha256: sha("recipe"),
        identity: writer("2026-12-08-99"),
        maxLifecycleEntries: 10,
        completedItemIds: [],
      }),
    ).rejects.toThrow(/roll back its digest revision/);

    // Uncompleted fold refusal
    const { day: badFoldDay, digestJson: badFoldJson } = buildDigest("2026-12-09", 1, [
      { item_id: "world-01", same_story_as: null },
      { item_id: "world-02", same_story_as: "world-01" },
    ]);
    await expect(
      recordStoryClustersObservation({
        stateDir,
        configDir: REPO_CONFIG_DIR,
        day: badFoldDay,
        digestJson: badFoldJson,
        candidate: {
          version: "2026-12-06",
          accepted_base: "b".repeat(40),
          source_delivery: "2026-12-09-1",
          cutoff: "2026-12-09T08:00:00Z",
          admitted_fresh_keys: [],
          groups: [],
          active: { version: "2026-12-06", cutoff: "2026-12-09T08:00:00Z", clusters: [] },
          lifecycle: [],
        },
        previous: loadedLegacy,
        recipeSha256: sha("recipe"),
        identity: writer("2026-12-09-1"),
        maxLifecycleEntries: 10,
        completedItemIds: ["world-01"],
      }),
    ).rejects.toThrow(/full representation completed/);

    // An unreadable late raw file, then a packed day whose file is gone, each stop the read.
    const late = join(stateDir, "raw", "story-clusters", "2026", "12", "08", "00000000-0000-8000-8000-000000000000.parquet");
    await mkdir(dirname(late), { recursive: true });
    await writeFile(late, "unreadable late retry");
    await expect(readAcceptedStoryClusters(stateDir, "2026-12-08", REPO_CONFIG_DIR)).rejects.toThrow(/cannot be read/);
    await rm(late);
    await rm(join(stateDir, ...compactResult.files[0]!.path.split("/")));
    await expect(readAcceptedStoryClusters(stateDir, "2026-12-08", REPO_CONFIG_DIR)).rejects.toThrow(
      /compact files disagree with the index/,
    );
  });

  test("preserves multi-revision cold and warm rows in numeric order across compact and raw tiers while returning max revision for accepted state", async () => {
    const root = await makeScratch();
    const stateDir = join(root, "state");

    // Pack revisions 1..10 into a single daily compact file (testing 10 >= 2 numeric ordering and multi-row compact verification).
    const compactRows = Array.from({ length: 10 }, (_, idx) => {
      const rev = idx + 1;
      const cutoff = `2026-12-14T${String(rev).padStart(2, "0")}:00:00Z`;
      return {
        identity: {
          ledger: "story-clusters" as const,
          covers: "2026-12-14",
          unit_id: createUuidV5(CLUSTER_UUID_NAMESPACE, `unit-14-${rev}`),
          run_id: `2026-12-14-${rev}`,
          attempt: 1,
          job: "assemble" as const,
          shard: 0,
          pipeline_name: null,
          task_name: null,
        },
        row: StoryClustersRowSchema.parse({
          version: "2026-12-13",
          date: "2026-12-14",
          observation_revision: rev,
          digest_revision: rev,
          digest_sha256: sha(`digest-14-${rev}`),
          assembly_git_sha: "a".repeat(40),
          accepted_base: "b".repeat(40),
          source_delivery: `2026-12-14-${rev}`,
          recipe_sha256: sha("recipe"),
          items_published: 4,
          items_grouping_eligible: 4,
          items_folded: 0,
          groups_with_folds: 0,
          largest_group_size: 0,
          active: { version: "2026-12-06", cutoff, clusters: [] },
          lifecycle: [],
          observed_at_utc: cutoff,
          multi_outlet_groups_today: 0,
          same_outlet_only_groups_today: 0,
          faithful_outlet_coverage_sum: 0,
          total_outlet_coverage_sum: 0,
          groups_with_earlier_outlets_36h: 0,
          items_linked_earlier_36h: 0,
          grouped_centroid_mean_cosine: null,
          worst_group_centroid_min_cosine: null,
          p10_group_centroid_min_cosine: null,
          boilerplate_collapsed_groups: 0,
          grouped_median_summary_words: null,
          silhouette_grouped: null,
          silhouette_all: null,
          davies_bouldin_index: null,
          calinski_harabasz_index: null,
          dbcv_index: null,
          hubness_skewness_k10: null,
          items_skipped_missing_time: 0,
          items_skipped_other: 0,
          merges_by_headline: 0,
          merges_by_singleton_cosine: 0,
          merges_by_centroid_guard: 0,
          merges_by_title_relax: 0,
          merges_vetoed_anchor: 0,
          merges_vetoed_same_outlet: 0,
          merges_vetoed_diameter: 0,
          merges_verified_same_event: 0,
          merges_rejected_different_event: 0,
          merges_deferred_stage2: 0,
          active_cluster_count: 0,
          lifecycle_merged_count: 0,
          lifecycle_expired_count: 0,
          encode_elapsed_ms: rev === 5 ? 45898.0 : 240.0,
          cluster_elapsed_ms: 3.1,
          verify_elapsed_ms: 15.0,
          vector_cache_hits: rev === 5 ? 0 : 4,
          vector_cache_misses: rev === 5 ? 4 : 0,
        }),
      };
    });

    const compactResult = await persistCompactLedger({
      ledger: "story-clusters",
      registryEntry: {
        name: "story-clusters",
        family: "story-clusters",
        lifecycle_status: "active",
        grain: "raw-and-compact",
        prefix: ["story-clusters"],
      },
      rowContract: { schema: StoryClustersRowSchema, schemaVersion: "2026-12-13" },
      rows: compactRows,
      outputRoot: stateDir,
      period: { tier: "compact", period: "daily", covers: "2026-12-14", builtFrom: 10 },
      writerContext: writer("2026-12-15-1"),
      ledgerSettings: { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" },
    });
    expect(compactResult.status).toBe("written");
    if (compactResult.status !== "written") throw new Error("expected compact file");
    const compactBytes = await Bun.file(join(stateDir, ...compactResult.files[0]!.path.split("/"))).bytes();
    const compactSha = createHash("sha256").update(compactBytes).digest("hex");

    const indexDir = join(stateDir, "compact", "story-clusters", "index");
    await mkdir(indexDir, { recursive: true });
    await writeFile(
      join(indexDir, "daily.json"),
      JSON.stringify({
        version: COMPACT_INDEX_VERSION,
        ledger: "story-clusters",
        period: "daily",
        entries: [{
          covers: "2026-12-14",
          state: "packed",
          rows: 10,
          bytes: compactBytes.byteLength,
          file_sha256: compactSha,
          set_aside: 0,
          lost_days: [],
        }],
        coverage: [],
      }),
    );
    for (const period of ["monthly", "yearly"] as const) {
      await writeFile(
        join(indexDir, `${period}.json`),
        JSON.stringify({ version: COMPACT_INDEX_VERSION, ledger: "story-clusters", period, entries: [], coverage: [] }),
      );
    }

    // Add a late raw revision 11 on the same day.
    const acceptedBeforeLate = await readAcceptedStoryClusters(stateDir, "2026-12-14", REPO_CONFIG_DIR);
    expect(acceptedBeforeLate?.observation_revision).toBe(10);

    const { day: day11, digestJson: json11 } = buildDigest("2026-12-14", 11);
    const late11 = await recordStoryClustersObservation({
      stateDir,
      configDir: REPO_CONFIG_DIR,
      day: day11,
      digestJson: json11,
      candidate: {
        version: "2026-12-06",
        accepted_base: "c".repeat(40),
        source_delivery: "2026-12-14-11",
        cutoff: "2026-12-14T11:30:00Z",
        admitted_fresh_keys: [],
        groups: [],
        active: { version: "2026-12-06", cutoff: "2026-12-14T11:30:00Z", clusters: [] },
        lifecycle: [],
      },
      previous: acceptedBeforeLate,
      recipeSha256: sha("recipe"),
      identity: writer("2026-12-14-11"),
      maxLifecycleEntries: 10,
      completedItemIds: [],
    });
    expect(late11.status).toBe("written");

    const allRevisions = await readStoryClusterRevisions(stateDir, "2026-12-14", REPO_CONFIG_DIR);
    expect(allRevisions.map(r => r.observation_revision)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(allRevisions[4]?.encode_elapsed_ms).toBe(45898.0);
    expect(allRevisions[9]?.encode_elapsed_ms).toBe(240.0);

    const acceptedAfterLate = await readAcceptedStoryClusters(stateDir, "2026-12-14", REPO_CONFIG_DIR);
    expect(acceptedAfterLate?.observation_revision).toBe(11);
  });
});
