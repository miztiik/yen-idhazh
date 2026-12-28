/** Does POST /api/2026-12-28/assemble-story-day enforce base confinement, accepted ledgers, and Top stories? */
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, test } from "bun:test";
import {
  COMPACT_INDEX_VERSION, CompactIndexSchema, createRootContext,
  deriveDigestItemId, deriveUrlKey, RowIdentitySchema,
} from "@idhazh/common-contracts";
import { createUnitId, persistLedger } from "@idhazh/ledger-file-writer";
import { z } from "zod";
import { assembleStoryDay, readEarlierDigestDays } from "../src/assemble-story-day";
import { createClusterApp } from "../src/create-cluster-app";
import {
  AcceptedStoryClustersObservation, AssembleStoryDayRequest, AssembleStoryItem, PreparedStoryDay,
} from "../src/declare-cluster-contracts";
import * as encoderClientContracts from "../src/declare-encoder-client-contracts";
import * as topStoriesClientContracts from "../src/declare-top-stories-client-contracts";
import {
  ASSEMBLE_STORY_DAY_PATH, ASSEMBLE_STORY_DAY_VERSION, CLUSTER_PATH,
  DRAW_PATH, HEALTH_PATH, LEASE_HEADER, RECORD_STORY_CLUSTERS_PATH, SCHEMA_PATH,
} from "../src/declare-cluster-paths";
import { formatInstantMicros, hoursToMicros, instantMicros } from "../src/cluster-utc";
import { identifyClusterRecipe, loadClusterRecipe, loadClusterSettings } from "../src/load-cluster-settings";
import { readEncoderBinding } from "../src/read-cluster-encoder";
import { readCommittedTopStoriesOrigin } from "../src/request-top-stories";
import type { ClusterEncoder } from "../src/read-cluster-encoder";
import { resolveStoryBase } from "../src/settle-story-clusters-candidate";

const ROOT = join(import.meta.dir, "../../..");
const SETTINGS_PATH = join(ROOT, "config/cluster-stories/settings.json");
const DAY = "2026-12-10";
const YESTERDAY = "2026-12-09";
const LEASE = "ab".repeat(32);

test("the cluster client reads the configured Top stories listener", async () => {
  const map = await Bun.file(join(ROOT, "config", "hono-server.json")).json();
  const address = map.listeners["top-stories"];
  const host = address.hostname === "::1" ? "[::1]" : address.hostname;
  expect(await readCommittedTopStoriesOrigin(ROOT)).toBe(`http://${host}:${address.port}`);
});

function sameTopicVector(seed: number, dimensions = 768): number[] {
  const vec = Array<number>(dimensions).fill(0);
  vec[0] = 1;
  vec[1] = seed * 0.01;
  return vec;
}

function distinctVector(slot: number, dimensions = 768): number[] {
  const vec = Array<number>(dimensions).fill(0);
  vec[(slot % (dimensions - 4)) + 2] = 1;
  return vec;
}

function createDeterministicEncoder(): ClusterEncoder {
  const encoderIdentity = {
    model_id: "owner/story-encoder",
    revision: "a".repeat(40),
    preset_sha256: "b".repeat(64),
    runtime: "transformers-js-onnx-fp32" as const,
    dimensions: 768 as const,
    max_tokens: 2048,
  };
  return {
    binding: {
      version: "2026-12-08",
      origin: "http://127.0.0.1:8796",
      pid: 42,
      lease: "cd".repeat(32),
      preset_file: "config/text-encoder/presets/embeddinggemma-2-onnx-fp32.json",
      encoder: encoderIdentity,
      request_timeout_ms: 30_000,
      max_response_bytes: 8_388_608,
    },
    bodyBytes: 1_048_576,
    batchTexts: 16,
    async encode(texts) {
      return texts.map((text, idx) => {
        const vector = text.includes("grid resilience pact")
          ? sameTopicVector(idx + 1)
          : text.includes("sovereign compute")
            ? distinctVector(10)
            : distinctVector(20 + idx);
        return {
          status: "encoded" as const,
          tokens_in: Math.max(1, text.split(/\s+/u).length),
          vector,
        };
      });
    },
  };
}

function makeStoryItem(overrides: Partial<AssembleStoryItem> & {
  item_id: string;
  source_id: string;
  source_name: string;
  title: string;
  summary: string;
}): AssembleStoryItem {
  return AssembleStoryItem.parse({
    vertical: overrides.item_id.startsWith("article-") ? null : (overrides.vertical ?? "world"),
    section_id: overrides.section_id ?? "world",
    source_url: overrides.source_url ?? `https://example.test/${overrides.item_id}`,
    published_at: `${DAY}T10:00:00Z`,
    time_source: "feed",
    band: "high",
    truncated: false,
    rank_score: 1.2,
    introduced_by_run: 1,
    carried_by: 2,
    ...overrides,
  });
}

async function startRealTopStoriesServer() {
  const createAppUrl = pathToFileURL(join(ROOT, "services/top-stories/src/create-top-stories-app.ts")).href;
  const loadCfgUrl = pathToFileURL(join(ROOT, "services/top-stories/src/load-top-stories-config.ts")).href;
  const { createTopStoriesApp } = await import(createAppUrl) as {
    createTopStoriesApp: (input: { config: unknown; diagnostics: { writeEvent: () => void } }) => {
      fetch: (req: Request) => Promise<Response> | Response;
    };
  };
  const { loadTopStoriesConfig } = await import(loadCfgUrl) as {
    loadTopStoriesConfig: (path: string) => Promise<unknown>;
  };
  const config = await loadTopStoriesConfig(join(ROOT, "config/top-stories.json"));
  const app = createTopStoriesApp({ config, diagnostics: { writeEvent: () => {} } });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: request => app.fetch(request),
  });
  return {
    origin: `http://127.0.0.1:${server.port}`,
    stop: async () => { await server.stop(true); },
  };
}

describe("assemble-story-day route and ownership checks", () => {
  test("prepares projected items, Top-stories leads, and settled story-clusters state from Parquet base", async () => {
    const repoDir = await mkdtemp(join(tmpdir(), "cluster-assemble-day-"));
    const topStories = await startRealTopStoriesServer();
    try {
      await cp(join(ROOT, "config"), join(repoDir, "config"), { recursive: true });
      const baseRel = "backend/var/story-base-1";
      const baseAbs = join(repoDir, baseRel);
      const stateDir = join(baseAbs, "state");
      await mkdir(stateDir, { recursive: true });

      const alreadyPublishedUrl = "https://example.test/already-published";
      const alreadyPublishedKey = deriveUrlKey(alreadyPublishedUrl);
      await persistLedger({
        ledger: "published",
        registryEntry: {
          name: "published",
          family: "published",
          lifecycle_status: "active",
          grain: "raw-and-compact",
          prefix: ["published"],
        },
        outputRoot: stateDir,
        ledgerSettings: { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" },
        rowContract: {
          schemaVersion: "2026-09-12T18:40",
          schema: z.strictObject({
            version: z.literal("2026-09-12T18:40"),
            url_key: z.string(),
            published_on: z.string(),
            item_id: z.string(),
          }),
        },
        period: { tier: "raw", covers: DAY },
        writerContext: {
          run_id: `${DAY}-1`,
          attempt: 1,
          job: "assemble",
          pipeline_name: null,
          task_name: null,
          shard: 0,
          producer: "stages.assemble",
          git_sha: "a".repeat(40),
        },
        rows: [{
          version: "2026-09-12T18:40",
          url_key: alreadyPublishedKey,
          published_on: DAY,
          item_id: "world-00",
        }],
      });

      const priorUrlKey = deriveUrlKey("https://example.test/earlier-grid");
      const priorUuid = "11111111-2222-5333-8444-555555555555";
      const priorCutoff = `${DAY}T11:00:00Z`;
      const priorExpires = "2026-12-11T23:00:00Z";
      const priorRow = AcceptedStoryClustersObservation.parse({
        version: "2026-12-07",
        date: DAY,
        observation_revision: 1,
        digest_revision: 1,
        digest_sha256: "1".repeat(64),
        assembly_git_sha: "a".repeat(40),
        accepted_base: "a".repeat(40),
        source_delivery: `${DAY}-1`,
        recipe_sha256: "2".repeat(64),
        items_published: 1,
        items_grouping_eligible: 1,
        items_folded: 0,
        groups_with_folds: 0,
        largest_group_size: 0,
        active: {
          version: "2026-12-06",
          cutoff: priorCutoff,
          clusters: [{
            cluster_id: priorUuid,
            keys: [{ canonical_key: priorUrlKey, first_accepted_at: priorCutoff }],
            last_report_at: priorCutoff,
            expires_at: priorExpires,
          }],
        },
        lifecycle: [{
          cluster_id: priorUuid,
          state: "active",
          changed_at: priorCutoff,
          last_report_at: priorCutoff,
          expires_at: priorExpires,
          survivor_id: null,
        }],
      });
      await persistLedger({
        ledger: "story-clusters",
        registryEntry: {
          name: "story-clusters",
          family: "story-clusters",
          lifecycle_status: "active",
          grain: "raw-and-compact",
          prefix: ["story-clusters"],
        },
        outputRoot: stateDir,
        ledgerSettings: { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" },
        rowContract: {
          schemaVersion: "2026-12-07",
          schema: AcceptedStoryClustersObservation,
        },
        period: { tier: "raw", covers: DAY },
        writerContext: {
          run_id: `${DAY}-1`,
          attempt: 1,
          job: "assemble",
          pipeline_name: null,
          task_name: null,
          shard: 0,
          producer: "stages.assemble",
          git_sha: "a".repeat(40),
        },
        rows: [priorRow],
      });

      const earlierDigestDir = join(baseAbs, "frontend/public/digest/2026/12/09");
      await mkdir(earlierDigestDir, { recursive: true });
      await writeFile(
        join(earlierDigestDir, "digest.json"),
        JSON.stringify({
          date: YESTERDAY,
          items: [{
            item_id: "world-90",
            vertical: "world",
            source_url: "https://example.test/earlier-grid",
            source_id: "feed-prev",
            source_name: "Yesterday Chronicle",
            title: "Parliament approves grid resilience pact",
            summary: "Lawmakers advanced the nationwide grid resilience pact in late session.",
            published_at: `${YESTERDAY}T22:00:00Z`,
            time_source: "feed",
            band: "high",
            truncated: false,
            rank_score: 1.5,
            introduced_by_run: 1,
            carried_by: 1,
          }],
        }),
      );

      const settings = await loadClusterSettings(SETTINGS_PATH);
      const recipe = await loadClusterRecipe(ROOT, settings);
      const encoder = createDeterministicEncoder();
      const identity = { recipe_sha256: identifyClusterRecipe(recipe), score_sha256: "d".repeat(64), encoder: encoder.binding.encoder };
      const app = createClusterApp({
        settings,
        recipe,
        identity,
        encoder,
        lease: LEASE,
        context: createRootContext(),
        cacheDir: join(repoDir, "backend/var/vector-cache"),
        root: repoDir,
        topStoriesOrigin: topStories.origin,
      });

      const schemaReply = await app.fetch(new Request(`http://127.0.0.1:8797${SCHEMA_PATH}`, {
        headers: { host: "127.0.0.1:8797", [LEASE_HEADER]: LEASE },
      }));
      expect(schemaReply.status).toBe(200);
      const openapi = await schemaReply.json() as { paths: Record<string, unknown> };
      expect(Object.keys(openapi.paths).sort()).toEqual([
        ASSEMBLE_STORY_DAY_PATH,
        CLUSTER_PATH,
        DRAW_PATH,
        HEALTH_PATH,
        RECORD_STORY_CLUSTERS_PATH,
      ].sort());

      const modernId = deriveDigestItemId(deriveUrlKey("https://example.test/grid-1"));
      const items: AssembleStoryItem[] = [
        makeStoryItem({
          item_id: modernId,
          vertical: null,
          section_id: "world",
          source_url: "https://example.test/grid-1",
          source_id: "feed-w1",
          source_name: "Newsroom One",
          title: "Parliament approves grid resilience pact",
          summary: "Lawmakers approved a nationwide grid resilience pact targeting storage links.",
          rank_score: 1.4,
        }),
        makeStoryItem({
          item_id: "world-12",
          section_id: "world",
          source_url: "https://example.test/grid-2",
          source_id: "feed-w2",
          source_name: "Newsroom Two",
          title: "Parliament approves grid resilience pact",
          summary: "The energy ministry confirmed passage of the grid resilience legislation today.",
          rank_score: 1.1,
        }),
        makeStoryItem({
          item_id: "world-13",
          section_id: "world",
          source_url: alreadyPublishedUrl,
          source_id: "feed-w3",
          source_name: "Newsroom Three",
          title: "Parliament approves grid resilience pact",
          summary: "Grid operators welcomed parliamentary approval of the cross-border reliability pact.",
          rank_score: 1.0,
        }),
        makeStoryItem({
          item_id: "ai-20",
          vertical: "ai",
          section_id: "ai",
          source_url: "https://example.test/ai-compute",
          source_id: "feed-ai",
          source_name: "AI Dispatch",
          title: "Nvidia expands sovereign compute cluster",
          summary: "Regional data centers added sovereign compute capacity under the new schedule.",
          rank_score: 1.6,
        }),
        makeStoryItem({
          item_id: "energy-30",
          vertical: "energy",
          section_id: "energy",
          source_url: "https://example.test/energy-storage",
          source_id: "feed-en",
          source_name: "Energy Wire",
          title: "Utility commissions coastal battery array",
          summary: "Engineers energized a four hundred megawatt coastal battery installation today.",
          rank_score: 1.3,
        }),
        makeStoryItem({
          item_id: "world-99",
          section_id: "world",
          source_url: "https://example.test/placeholder",
          source_id: "feed-skip",
          source_name: "Placeholder Wire",
          title: "Placeholder item",
          summary: "...",
          same_story_as: "world-12",
          also_covered_by: 3,
        }),
      ];

      const requestBody = AssembleStoryDayRequest.parse({
        version: ASSEMBLE_STORY_DAY_VERSION,
        date: DAY,
        now: `${DAY}T10:30:00Z`,
        publish: true,
        accepted_base: "b".repeat(40),
        source_delivery: `${DAY}-2`,
        base_dir: baseRel,
        published_window_days: 7,
        items,
        fresh_item_ids: items.map(item => item.item_id),
        top_stories: {
          generated_at: `${DAY}T12:00:00Z`,
          watchlist: [{ id: "nvidia", display_name: "Nvidia", terms: ["nvidia"] }],
          desk_names: { world: "World", ai: "AI", energy: "Energy" },
          policy: {
            leading_stories: 5,
            leading_per_desk: 2,
            leading_min: 3,
            lead_cluster_floor: 3,
            lead_max_yesterday: 1,
            lead_reach_weight: 0.35,
            lead_today_weight: 0.25,
            lead_freshness_weight: 0.15,
            lead_article_weight: 0.15,
            lead_watched_weight: 0.1,
            lead_full_newsrooms: 20,
            lead_multi_outlet_floor: 3,
            lead_cluster_min_summary_words: 5,
            freshness_offset_hours: 6.0,
            freshness_scale_hours: 24.0,
            freshness_decay_at_scale: 0.5,
          },
          request_timeout_ms: 10_000,
          max_response_bytes: 1_048_576,
        },
      });

      const response = await app.fetch(new Request(`http://127.0.0.1:8797${ASSEMBLE_STORY_DAY_PATH}`, {
        method: "POST",
        headers: {
          host: "127.0.0.1:8797",
          "content-type": "application/json",
          [LEASE_HEADER]: LEASE,
        },
        body: JSON.stringify(requestBody),
      }));
      expect(response.status).toBe(200);
      const prepared = PreparedStoryDay.parse(await response.json());

      const projectedById = new Map(prepared.projected_items.map(entry => [entry.item_id, entry]));
      expect(projectedById.get(modernId)).toEqual({
        item_id: modernId,
        same_story_as: null,
        also_covered_by: 2,
        also_ran_earlier: [{ date: YESTERDAY, item_id: "world-90", source_name: "Yesterday Chronicle" }],
        newsrooms_previous_day: 1,
        story_newsrooms: 4,
      });
      expect(projectedById.get("world-12")?.same_story_as).toBe(modernId);
      expect(projectedById.get("world-13")?.same_story_as).toBe(modernId);
      // Placeholder summary cleared its stale grouping fields and was NOT admitted as fresh!
      expect(projectedById.get("world-99")).toEqual({
        item_id: "world-99",
        same_story_as: null,
        also_covered_by: null,
        also_ran_earlier: [],
        newsrooms_previous_day: null,
        story_newsrooms: null,
      });

      expect(prepared.leads.map(lead => [lead.item_id, lead.reason_kind, lead.reason_subject])).toEqual([
        [modernId, "multi-outlet-cluster", null],
        ["ai-20", "watchlist", "Nvidia"],
        ["energy-30", "carried-by", null],
      ]);
      // Three newsrooms today plus yesterday's one, counted by the cluster service for the score.
      expect(prepared.leads[0]!.reason).toBe("Four of our sources covered this story, three of them today.");
      expect(prepared.top_stories_observations?.leads[0]).toMatchObject({ newsrooms_today: 3, story_newsrooms: 4 });
      expect(prepared.top_stories_observations?.stats.selected_multi_outlet_clusters).toBe(1);

      const settled = prepared.candidate_cluster_state;
      expect(settled).not.toBeNull();
      expect(settled!.observation_revision).toBe(2);
      // Monotonic cutoff: requested 10:30Z advanced to prior 11:00Z!
      expect(settled!.candidate.cutoff).toBe(priorCutoff);
      // Already-published URL and placeholder "..." were excluded from fresh admissions!
      expect(settled!.candidate.admitted_fresh_keys).toEqual([
        deriveUrlKey("https://example.test/grid-1"),
        deriveUrlKey("https://example.test/grid-2"),
        deriveUrlKey("https://example.test/ai-compute"),
        deriveUrlKey("https://example.test/energy-storage"),
      ].sort());
      // Prior active UUID preserved across shared earlier-grid member!
      expect(settled!.candidate.active.clusters.map(c => c.cluster_id)).toContain(priorUuid);
      expect(settled!.rollup).toMatchObject({
        multi_outlet_groups_today: 1,
        same_outlet_only_groups_today: 0,
        faithful_outlet_coverage_sum: 3,
        total_outlet_coverage_sum: 3,
        groups_with_earlier_outlets_36h: 1,
        items_linked_earlier_36h: 3,
        boilerplate_collapsed_groups: 0,
        items_skipped_missing_time: 0,
        items_skipped_other: 1,
        vector_cache_hits: 0,
        vector_cache_misses: 12,
      });
      expect(settled!.rollup!.grouped_centroid_mean_cosine).not.toBeNull();

      // Check-only mode suppresses candidate_cluster_state and clocks:
      const checkOnlyReply = await app.fetch(new Request(`http://127.0.0.1:8797${ASSEMBLE_STORY_DAY_PATH}`, {
        method: "POST",
        headers: {
          host: "127.0.0.1:8797",
          "content-type": "application/json",
          [LEASE_HEADER]: LEASE,
        },
        body: JSON.stringify({ ...requestBody, publish: false, top_stories: null }),
      }));
      expect(checkOnlyReply.status).toBe(200);
      const checkOnly = PreparedStoryDay.parse(await checkOnlyReply.json());
      expect(checkOnly.candidate_cluster_state).toBeNull();
      expect(checkOnly.leads).toEqual([]);
    } finally {
      await topStories.stop();
      await rm(repoDir, { recursive: true, force: true });
    }
  });

  test("decodes packed daily, monthly, and yearly compact Parquet partitions for story-clusters and published", async () => {
    const repoDir = await mkdtemp(join(tmpdir(), "cluster-compact-base-"));
    try {
      const configDir = join(repoDir, "config");
      await cp(join(ROOT, "config"), configDir, { recursive: true });

      const ledgersPath = join(configDir, "ledgers.json");
      const ledgersJson = JSON.parse(await readFile(ledgersPath, "utf-8")) as {
        families: Array<{ name: string; onboarded: string }>;
      };
      const clusterFamily = ledgersJson.families.find(entry => entry.name === "story-clusters");
      expect(clusterFamily).toBeDefined();
      clusterFamily!.onboarded = "2025-12-30";
      await writeFile(ledgersPath, JSON.stringify(ledgersJson, null, 2));

      const editionDay = "2026-02-02";
      const baseRel = "backend/var/compact-story-base";
      const baseAbs = join(repoDir, baseRel);
      const stateDir = join(baseAbs, "state");
      await mkdir(stateDir, { recursive: true });

      const compactWriter = {
        run_id: `${editionDay}-1`,
        attempt: 1,
        job: "run-tasks" as const,
        pipeline_name: null,
        task_name: null,
        shard: 0,
        producer: "gardener.compact",
        git_sha: "a".repeat(40),
      };
      const ledgerSettings = {
        format: "parquet" as const,
        compression_raw: "snappy" as const,
        compression_compact: "zstd" as const,
      };
      const publishedRowSchema = z.strictObject({
        version: z.literal("2026-09-12T18:40"),
        url_key: z.string(),
        published_on: z.string(),
        item_id: z.string(),
      });

      const makeIdentity = (ledger: "story-clusters" | "published", day: string) => {
        const unitId = createUnitId({
          ledger,
          covers: day,
          runId: `${day}-1`,
          job: "assemble",
          pipelineName: null,
          taskName: null,
          shard: 0,
          producer: "stages.assemble",
        });
        return RowIdentitySchema.parse({
          ledger,
          covers: day,
          run_id: `${day}-1`,
          attempt: 1,
          job: "assemble",
          pipeline_name: null,
          task_name: null,
          shard: 0,
          unit_id: unitId,
        });
      };

      const settings = await loadClusterSettings(SETTINGS_PATH);
      const recipe = await loadClusterRecipe(ROOT, settings);
      const encoder = createDeterministicEncoder();
      const identity = { recipe_sha256: identifyClusterRecipe(recipe), score_sha256: "d".repeat(64), encoder: encoder.binding.encoder };

      const makeObservation = (day: string, uuid: string, url: string) => {
        const cutoff = `${day}T18:00:00Z`;
        const expiresAt = formatInstantMicros(instantMicros(cutoff) + hoursToMicros(recipe.inactivity_hours));
        return AcceptedStoryClustersObservation.parse({
          version: "2026-12-07",
          date: day,
          observation_revision: 1,
          digest_revision: 1,
          digest_sha256: "1".repeat(64),
          assembly_git_sha: "a".repeat(40),
          accepted_base: "a".repeat(40),
          source_delivery: `${day}-1`,
          recipe_sha256: "2".repeat(64),
          items_published: 1,
          items_grouping_eligible: 1,
          items_folded: 0,
          groups_with_folds: 0,
          largest_group_size: 0,
          active: {
            version: "2026-12-06",
            cutoff,
            clusters: [{
              cluster_id: uuid,
              keys: [{ canonical_key: deriveUrlKey(url), first_accepted_at: cutoff }],
              last_report_at: cutoff,
              expires_at: expiresAt,
            }],
          },
          lifecycle: [{
            cluster_id: uuid,
            state: "active",
            changed_at: cutoff,
            last_report_at: cutoff,
            expires_at: expiresAt,
            survivor_id: null,
          }],
        });
      };

      const writeCompactEntry = async (
        relPath: string,
        covers: string,
        rows: number,
      ) => {
        const bytes = await readFile(join(stateDir, relPath));
        return {
          covers,
          rows,
          bytes: bytes.byteLength,
          file_sha256: createHash("sha256").update(bytes).digest("hex"),
        };
      };

      const yearlyCluster = await persistLedger({
        ledger: "story-clusters",
        registryEntry: {
          name: "story-clusters",
          family: "story-clusters",
          lifecycle_status: "active",
          grain: "raw-and-compact",
          prefix: ["story-clusters"],
        },
        outputRoot: stateDir,
        ledgerSettings,
        rowContract: { schemaVersion: "2026-12-07", schema: AcceptedStoryClustersObservation },
        period: { tier: "compact", period: "yearly", covers: "2025", builtFrom: 1 },
        writerContext: compactWriter,
        rows: [{
          identity: makeIdentity("story-clusters", "2025-12-30"),
          row: makeObservation(
            "2025-12-30",
            "11111111-1111-5111-8111-111111111111",
            "https://example.test/cluster-2025",
          ),
        }],
      });
      expect(yearlyCluster.status).toBe("written");
      expect(yearlyCluster.files[0]!.path).toBe("compact/story-clusters/yearly/2025/2025.parquet");

      const monthlyCluster = await persistLedger({
        ledger: "story-clusters",
        registryEntry: {
          name: "story-clusters",
          family: "story-clusters",
          lifecycle_status: "active",
          grain: "raw-and-compact",
          prefix: ["story-clusters"],
        },
        outputRoot: stateDir,
        ledgerSettings,
        rowContract: { schemaVersion: "2026-12-07", schema: AcceptedStoryClustersObservation },
        period: { tier: "compact", period: "monthly", covers: "2026-01", builtFrom: 1 },
        writerContext: compactWriter,
        rows: [{
          identity: makeIdentity("story-clusters", "2026-01-15"),
          row: makeObservation(
            "2026-01-15",
            "22222222-2222-5222-8222-222222222222",
            "https://example.test/cluster-jan",
          ),
        }],
      });
      expect(monthlyCluster.status).toBe("written");
      expect(monthlyCluster.files[0]!.path).toBe("compact/story-clusters/monthly/2026/01.parquet");

      const carryUuid = "33333333-3333-5333-8333-333333333333";
      const carryUrl = "https://example.test/daily-grid-lead";
      const dailyCluster = await persistLedger({
        ledger: "story-clusters",
        registryEntry: {
          name: "story-clusters",
          family: "story-clusters",
          lifecycle_status: "active",
          grain: "raw-and-compact",
          prefix: ["story-clusters"],
        },
        outputRoot: stateDir,
        ledgerSettings,
        rowContract: { schemaVersion: "2026-12-07", schema: AcceptedStoryClustersObservation },
        period: { tier: "compact", period: "daily", covers: "2026-02-01", builtFrom: 1 },
        writerContext: compactWriter,
        rows: [{
          identity: makeIdentity("story-clusters", "2026-02-01"),
          row: makeObservation("2026-02-01", carryUuid, carryUrl),
        }],
      });
      expect(dailyCluster.status).toBe("written");
      expect(dailyCluster.files[0]!.path).toBe("compact/story-clusters/daily/2026/02/01.parquet");

      const clusterIndexDir = join(stateDir, "compact/story-clusters/index");
      await mkdir(clusterIndexDir, { recursive: true });
      for (const [period, entry] of [
        ["yearly", await writeCompactEntry(yearlyCluster.files[0]!.path, "2025", 1)] as const,
        ["monthly", await writeCompactEntry(monthlyCluster.files[0]!.path, "2026-01", 1)] as const,
        ["daily", await writeCompactEntry(dailyCluster.files[0]!.path, "2026-02-01", 1)] as const,
      ]) {
        const index = CompactIndexSchema.parse({
          version: COMPACT_INDEX_VERSION,
          ledger: "story-clusters",
          period,
          entries: [entry],
          coverage: [],
        });
        await writeFile(join(clusterIndexDir, `${period}.json`), JSON.stringify(index, null, 2));
      }

      const yearlyPubUrl = "https://example.test/published-yearly";
      const monthlyPubUrl = "https://example.test/published-monthly";
      const dailyPubUrl = "https://example.test/published-daily";

      const yearlyPub = await persistLedger({
        ledger: "published",
        registryEntry: {
          name: "published",
          family: "published",
          lifecycle_status: "active",
          grain: "raw-and-compact",
          prefix: ["published"],
        },
        outputRoot: stateDir,
        ledgerSettings,
        rowContract: { schemaVersion: "2026-09-12T18:40", schema: publishedRowSchema },
        period: { tier: "compact", period: "yearly", covers: "2025", builtFrom: 1 },
        writerContext: compactWriter,
        rows: [{
          identity: makeIdentity("published", "2025-12-30"),
          row: {
            version: "2026-09-12T18:40",
            url_key: deriveUrlKey(yearlyPubUrl),
            published_on: "2025-12-30",
            item_id: "world-01",
          },
        }],
      });
      expect(yearlyPub.status).toBe("written");
      expect(yearlyPub.files[0]!.path).toBe("compact/published/yearly/2025/2025.parquet");

      const monthlyPub = await persistLedger({
        ledger: "published",
        registryEntry: {
          name: "published",
          family: "published",
          lifecycle_status: "active",
          grain: "raw-and-compact",
          prefix: ["published"],
        },
        outputRoot: stateDir,
        ledgerSettings,
        rowContract: { schemaVersion: "2026-09-12T18:40", schema: publishedRowSchema },
        period: { tier: "compact", period: "monthly", covers: "2026-01", builtFrom: 1 },
        writerContext: compactWriter,
        rows: [{
          identity: makeIdentity("published", "2026-01-15"),
          row: {
            version: "2026-09-12T18:40",
            url_key: deriveUrlKey(monthlyPubUrl),
            published_on: "2026-01-15",
            item_id: "world-02",
          },
        }],
      });
      expect(monthlyPub.status).toBe("written");
      expect(monthlyPub.files[0]!.path).toBe("compact/published/monthly/2026/01.parquet");

      const dailyPub = await persistLedger({
        ledger: "published",
        registryEntry: {
          name: "published",
          family: "published",
          lifecycle_status: "active",
          grain: "raw-and-compact",
          prefix: ["published"],
        },
        outputRoot: stateDir,
        ledgerSettings,
        rowContract: { schemaVersion: "2026-09-12T18:40", schema: publishedRowSchema },
        period: { tier: "compact", period: "daily", covers: "2026-02-01", builtFrom: 1 },
        writerContext: compactWriter,
        rows: [{
          identity: makeIdentity("published", "2026-02-01"),
          row: {
            version: "2026-09-12T18:40",
            url_key: deriveUrlKey(dailyPubUrl),
            published_on: "2026-02-01",
            item_id: "world-03",
          },
        }],
      });
      expect(dailyPub.status).toBe("written");
      expect(dailyPub.files[0]!.path).toBe("compact/published/daily/2026/02/01.parquet");

      const pubIndexDir = join(stateDir, "compact/published/index");
      await mkdir(pubIndexDir, { recursive: true });
      for (const [period, entry] of [
        ["yearly", await writeCompactEntry(yearlyPub.files[0]!.path, "2025", 1)] as const,
        ["monthly", await writeCompactEntry(monthlyPub.files[0]!.path, "2026-01", 1)] as const,
        ["daily", await writeCompactEntry(dailyPub.files[0]!.path, "2026-02-01", 1)] as const,
      ]) {
        const index = CompactIndexSchema.parse({
          version: COMPACT_INDEX_VERSION,
          ledger: "published",
          period,
          entries: [entry],
          coverage: [],
        });
        await writeFile(join(pubIndexDir, `${period}.json`), JSON.stringify(index, null, 2));
      }

      const resolved = await resolveStoryBase({
        stateDir,
        configDir,
        revision: "c".repeat(40),
        day: editionDay,
        publishedWindowDays: 35,
        now: `${editionDay}T12:00:00Z`,
        preparedCutoff: null,
        publish: true,
      });
      expect(resolved.maySettle).toBe(true);
      expect(resolved.previous?.date).toBe("2026-02-01");
      expect(resolved.active.clusters.map(cluster => cluster.cluster_id)).toEqual([carryUuid]);
      expect([...resolved.priorKeys].sort()).toEqual([
        deriveUrlKey(yearlyPubUrl),
        deriveUrlKey(monthlyPubUrl),
        deriveUrlKey(dailyPubUrl),
      ].sort());

      const earlierDigestDir = join(baseAbs, "frontend/public/digest/2026/02/01");
      await mkdir(earlierDigestDir, { recursive: true });
      await writeFile(
        join(earlierDigestDir, "digest.json"),
        JSON.stringify({
          date: "2026-02-01",
          items: [{
            item_id: "world-90",
            vertical: "world",
            source_url: carryUrl,
            source_id: "feed-prev",
            source_name: "Yesterday Chronicle",
            title: "Parliament approves grid resilience pact",
            summary: "Lawmakers advanced the nationwide grid resilience pact in late session.",
            published_at: "2026-02-01T17:30:00Z",
            time_source: "feed",
            band: "high",
            truncated: false,
            rank_score: 1.5,
            introduced_by_run: 1,
            carried_by: 1,
          }],
        }),
      );

      const freshGridUrl = "https://example.test/fresh-grid-feb2";
      const candidateItems: AssembleStoryItem[] = [
        makeStoryItem({
          item_id: "world-10",
          source_url: freshGridUrl,
          published_at: `${editionDay}T10:00:00Z`,
          source_id: "feed-fresh",
          source_name: "Grid Wire",
          title: "Parliament approves grid resilience pact",
          summary: "Lawmakers approved the nationwide grid resilience pact with cross-party backing.",
        }),
        makeStoryItem({
          item_id: "world-11",
          source_url: yearlyPubUrl,
          published_at: `${editionDay}T10:05:00Z`,
          source_id: "feed-y",
          source_name: "Yearly Archive Wire",
          title: "Utility commissions coastal battery array",
          summary: "Engineers energized a coastal battery installation under the regional schedule.",
        }),
        makeStoryItem({
          item_id: "world-12",
          source_url: monthlyPubUrl,
          published_at: `${editionDay}T10:10:00Z`,
          source_id: "feed-m",
          source_name: "Monthly Archive Wire",
          title: "Sovereign compute hub adds capacity",
          summary: "Operators brought sovereign compute racks online in the northern corridor.",
        }),
        makeStoryItem({
          item_id: "world-13",
          source_url: dailyPubUrl,
          published_at: `${editionDay}T10:15:00Z`,
          source_id: "feed-d",
          source_name: "Daily Archive Wire",
          title: "Harbor freight corridor reopens",
          summary: "Port authorities reopened the eastern harbor freight corridor at dawn.",
        }),
      ];

      const assembled = await assembleStoryDay({
        root: repoDir,
        request: AssembleStoryDayRequest.parse({
          version: ASSEMBLE_STORY_DAY_VERSION,
          date: editionDay,
          now: `${editionDay}T12:00:00Z`,
          publish: true,
          accepted_base: "c".repeat(40),
          source_delivery: `${editionDay}-1`,
          base_dir: baseRel,
          published_window_days: 35,
          items: candidateItems,
          fresh_item_ids: candidateItems.map(item => item.item_id),
          top_stories: null,
        }),
        settings,
        recipe,
        identity,
        encoder,
        operation: createRootContext(),
        deadline: performance.now() + 30_000,
        signal: new AbortController().signal,
        cacheDir: join(repoDir, "backend/var/vector-cache"),
      });

      const settled = assembled.result.candidate_cluster_state;
      expect(settled).not.toBeNull();
      expect(settled!.observation_revision).toBe(1);
      expect(settled!.candidate.admitted_fresh_keys).toEqual([deriveUrlKey(freshGridUrl)]);
      expect(settled!.candidate.active.clusters.map(cluster => cluster.cluster_id)).toContain(carryUuid);

      // Unindexed compact leaf file at daily/2026/02/01.parquet is refused by stem check:
      await writeFile(
        join(clusterIndexDir, "daily.json"),
        JSON.stringify(CompactIndexSchema.parse({
          version: COMPACT_INDEX_VERSION,
          ledger: "story-clusters",
          period: "daily",
          entries: [],
          coverage: [],
        }), null, 2),
      );
      await expect(resolveStoryBase({
        stateDir,
        configDir,
        revision: "c".repeat(40),
        day: editionDay,
        publishedWindowDays: 35,
        now: `${editionDay}T12:00:00Z`,
        preparedCutoff: null,
        publish: true,
      })).rejects.toThrow("story-clusters 2026-02-01: compact file has no index entry");
    } finally {
      await rm(repoDir, { recursive: true, force: true });
    }
  });

  test("refuses symlinked or out-of-var base_dir, incomplete compact indexes, and unauthenticated requests", async () => {
    const repoDir = await mkdtemp(join(tmpdir(), "cluster-refusals-"));
    const outsideDir = await mkdtemp(join(tmpdir(), "cluster-outside-"));
    try {
      await cp(join(ROOT, "config"), join(repoDir, "config"), { recursive: true });
      await mkdir(join(repoDir, "backend/var/real-base/state/compact/story-clusters/index"), { recursive: true });
      await symlink(outsideDir, join(repoDir, "backend/var/symlink-base"), "junction");

      const settings = await loadClusterSettings(SETTINGS_PATH);
      const recipe = await loadClusterRecipe(ROOT, settings);
      const encoder = createDeterministicEncoder();
      const identity = { recipe_sha256: identifyClusterRecipe(recipe), score_sha256: "d".repeat(64), encoder: encoder.binding.encoder };
      const app = createClusterApp({
        settings,
        recipe,
        identity,
        encoder,
        lease: LEASE,
        root: repoDir,
      });

      const validItem = makeStoryItem({
        item_id: "world-01",
        source_id: "feed-1",
        source_name: "Wire",
        title: "Headline",
        summary: "Summary text.",
      });
      const basePayload = {
        version: ASSEMBLE_STORY_DAY_VERSION,
        date: DAY,
        now: `${DAY}T12:00:00Z`,
        publish: true,
        accepted_base: "a".repeat(40),
        source_delivery: `${DAY}-1`,
        base_dir: "backend/var/symlink-base",
        published_window_days: 7,
        items: [validItem],
        fresh_item_ids: ["world-01"],
        top_stories: null,
      };

      // Symlink/junction inside backend/var -> 422 INVALID_REQUEST
      const symlinkReply = await app.fetch(new Request(`http://127.0.0.1:8797${ASSEMBLE_STORY_DAY_PATH}`, {
        method: "POST",
        headers: { host: "127.0.0.1:8797", "content-type": "application/json", [LEASE_HEADER]: LEASE },
        body: JSON.stringify(basePayload),
      }));
      expect(symlinkReply.status).toBe(422);
      expect(await symlinkReply.json()).toEqual({ version: "2026-12-06", status: "refused", code: "INVALID_REQUEST" });

      // Incomplete compact index (daily.json alone without monthly.json / yearly.json) -> 422 INVALID_REQUEST
      await writeFile(
        join(repoDir, "backend/var/real-base/state/compact/story-clusters/index/daily.json"),
        JSON.stringify({
          version: "2026-11-25",
          ledger: "story-clusters",
          period: "daily",
          entries: [],
          coverage: [],
        }),
      );
      const incompleteReply = await app.fetch(new Request(`http://127.0.0.1:8797${ASSEMBLE_STORY_DAY_PATH}`, {
        method: "POST",
        headers: { host: "127.0.0.1:8797", "content-type": "application/json", [LEASE_HEADER]: LEASE },
        body: JSON.stringify({ ...basePayload, base_dir: "backend/var/real-base" }),
      }));
      expect(incompleteReply.status).toBe(422);

      // Transport / lease / origin / host guards
      for (const [path, method, extra, expectedStatus, expectedCode] of [
        [HEALTH_PATH, "GET", { origin: "http://127.0.0.1:8797" }, 403, "ORIGIN_FORBIDDEN"],
        [HEALTH_PATH, "GET", { host: "foreign.test" }, 403, "HOST_FORBIDDEN"],
        [HEALTH_PATH, "GET", { [LEASE_HEADER]: "00" }, 403, "LEASE_FORBIDDEN"],
        [`${ASSEMBLE_STORY_DAY_PATH}/`, "POST", {}, 404, "NOT_FOUND"],
        [ASSEMBLE_STORY_DAY_PATH, "GET", {}, 405, "METHOD_NOT_ALLOWED"],
      ] as const) {
        const res = await app.fetch(new Request(`http://127.0.0.1:8797${path}`, {
          method,
          headers: { host: "127.0.0.1:8797", [LEASE_HEADER]: LEASE, ...extra },
        }));
        expect(res.status).toBe(expectedStatus);
        expect(await res.json()).toEqual({ version: "2026-12-06", status: "refused", code: expectedCode });
      }
    } finally {
      await rm(repoDir, { recursive: true, force: true });
      await rm(outsideDir, { recursive: true, force: true });
    }
  });

  test("verifies private encoder binding against exact selected preset path and bytes", async () => {
    const dir = await mkdtemp(join(tmpdir(), "encoder-binding-check-"));
    try {
      const presetRel = "config/text-encoder/presets/example.json";
      const presetBytes = Buffer.from('{\n  "preset": "exact"\n}\n');
      await mkdir(join(dir, "config/text-encoder/presets"), { recursive: true });
      await writeFile(join(dir, presetRel), presetBytes);
      const bindingFile = join(dir, "binding.json");
      const bindingPayload = {
        version: "2026-12-08",
        origin: "http://127.0.0.1:8796",
        pid: 13,
        lease: "a1".repeat(32),
        preset_file: presetRel,
        encoder: {
          model_id: "owner/export",
          revision: "a".repeat(40),
          preset_sha256: createHash("sha256").update(presetBytes).digest("hex"),
          runtime: "transformers-js-onnx-fp32",
          dimensions: 768,
          max_tokens: 2048,
        },
        request_timeout_ms: 30_000,
        max_response_bytes: 100_000,
      };
      await writeFile(bindingFile, JSON.stringify(bindingPayload));
      expect((await readEncoderBinding(dir, presetRel, bindingFile)).pid).toBe(13);
      await expect(
        readEncoderBinding(dir, "config/text-encoder/presets/other.json", bindingFile),
      ).rejects.toThrow("Encoder preset differs");
      await writeFile(join(dir, presetRel), Buffer.concat([presetBytes, Buffer.from("\n")]));
      await expect(readEncoderBinding(dir, presetRel, bindingFile)).rejects.toThrow("Encoder preset differs");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("bounds earlier digest day reads by window_hours and skips missing archive days quietly", async () => {
    const dir = await mkdtemp(join(tmpdir(), "earlier-digest-window-"));
    try {
      const digestRoot = join(dir, "digest");
      const writeDay = async (date: string) => {
        const [year, month, dom] = date.split("-");
        const folder = join(digestRoot, year!, month!, dom!);
        await mkdir(folder, { recursive: true });
        await writeFile(
          join(folder, "digest.json"),
          JSON.stringify({
            date,
            items: [{
              item_id: "world-01",
              vertical: "world",
              source_url: `https://example.test/${date}`,
              source_id: "feed-1",
              source_name: "Archive Wire",
              title: `Report for ${date}`,
              summary: "Published summary words.",
              published_at: `${date}T12:00:00Z`,
              time_source: "feed",
              band: "high",
              truncated: false,
              rank_score: 1.0,
              introduced_by_run: 1,
              carried_by: 1,
            }],
          }),
        );
      };

      for (let dom = 20; dom <= 30; dom++) {
        await writeDay(`2026-08-${String(dom).padStart(2, "0")}`);
      }

      // 36h window from 08:00 UTC on 2026-08-31 reaches 2026-08-30 and 2026-08-29 newest-first, ignoring 8 older days!
      const thirtySix = await readEarlierDigestDays(digestRoot, "2026-08-31", "2026-08-31T08:00:00Z", 36);
      expect(thirtySix.map(day => day.date)).toEqual(["2026-08-30", "2026-08-29"]);
      expect(thirtySix[0]!.items).toHaveLength(1);
      expect(thirtySix[0]!.items[0]!.item_id).toBe("world-01");

      // 12h window from 2026-08-31T08:00:00Z reaches only 2026-08-30!
      const twelve = await readEarlierDigestDays(digestRoot, "2026-08-31", "2026-08-31T08:00:00Z", 12);
      expect(twelve.map(day => day.date)).toEqual(["2026-08-30"]);

      // 0h window opens nothing at all!
      const zero = await readEarlierDigestDays(digestRoot, "2026-08-31", "2026-08-31T08:00:00Z", 0);
      expect(zero).toEqual([]);

      // Missing day in archive is a quiet miss!
      await rm(join(digestRoot, "2026/08/30/digest.json"));
      const missingLatest = await readEarlierDigestDays(digestRoot, "2026-08-31", "2026-08-31T08:00:00Z", 36);
      expect(missingLatest.map(day => day.date)).toEqual(["2026-08-29"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("keeps local encoder and Top-stories client contracts in exact step with sibling services", async () => {
    const encoderUrl = pathToFileURL(join(ROOT, "services/text-encoder/src/declare-encoder-contracts.ts")).href;
    const topPathsUrl = pathToFileURL(join(ROOT, "services/top-stories/src/declare-api-paths.ts")).href;
    const topContractsUrl = pathToFileURL(join(ROOT, "services/top-stories/src/declare-selection-contracts.ts")).href;
    const encoderSource = await import(encoderUrl) as Record<string, unknown>;
    const topPathsSource = await import(topPathsUrl) as Record<string, unknown>;
    const topSource = await import(topContractsUrl) as Record<string, unknown>;

    expect(encoderClientContracts.ENCODER_VERSION).toBe(encoderSource.ENCODER_VERSION as "2026-12-08");
    expect(encoderClientContracts.ENCODE_PATH).toBe(encoderSource.ENCODE_PATH as typeof encoderClientContracts.ENCODE_PATH);
    expect(encoderClientContracts.HEALTH_PATH).toBe(encoderSource.HEALTH_PATH as typeof encoderClientContracts.HEALTH_PATH);
    expect(encoderClientContracts.SCHEMA_PATH).toBe(encoderSource.SCHEMA_PATH as typeof encoderClientContracts.SCHEMA_PATH);
    expect(encoderClientContracts.LEASE_HEADER).toBe(encoderSource.LEASE_HEADER as typeof encoderClientContracts.LEASE_HEADER);

    const schemaProperties = (schema: z.ZodType) => {
      const json = z.toJSONSchema(schema, { io: "input" }) as { properties?: Record<string, unknown>; required?: string[] };
      return {
        keys: Object.keys(json.properties ?? {}).sort(),
        required: [...(json.required ?? [])].sort(),
      };
    };

    expect(schemaProperties(encoderClientContracts.EncoderIdentitySchema)).toEqual(
      schemaProperties(encoderSource.EncoderIdentitySchema as z.ZodType),
    );
    expect(schemaProperties(encoderClientContracts.EncoderBindingSchema)).toEqual(
      schemaProperties(encoderSource.EncoderBindingSchema as z.ZodType),
    );
    expect(schemaProperties(encoderClientContracts.EncoderHealthSchema)).toEqual(
      schemaProperties(encoderSource.EncoderHealthSchema as z.ZodType),
    );
    expect(encoderClientContracts.TextSkipCodeSchema.options).toEqual(
      (encoderSource.TextSkipCodeSchema as typeof encoderClientContracts.TextSkipCodeSchema).options,
    );
    expect(encoderClientContracts.EncoderErrorCodeSchema.options).toEqual(
      (encoderSource.EncoderErrorCodeSchema as typeof encoderClientContracts.EncoderErrorCodeSchema).options,
    );

    expect(topStoriesClientContracts.SELECT_TOP_STORIES_PATH).toBe(
      topPathsSource.SELECT_TOP_STORIES_PATH as typeof topStoriesClientContracts.SELECT_TOP_STORIES_PATH,
    );
    expect(topStoriesClientContracts.TOP_STORIES_CONTRACT_VERSION).toBe(
      topSource.TOP_STORIES_CONTRACT_VERSION as "2026-12-28",
    );
    expect(topStoriesClientContracts.TOP_STORIES_ALGORITHM_VERSION).toBe(
      topSource.TOP_STORIES_ALGORITHM_VERSION as "2026-12-28",
    );
    expect(topStoriesClientContracts.TOP_STORIES_ALGORITHM).toBe(
      topSource.TOP_STORIES_ALGORITHM as "centroid-cluster-and-watchlist",
    );
    expect(schemaProperties(topStoriesClientContracts.SelectTopStoriesRequestSchema)).toEqual(
      schemaProperties(topSource.SelectTopStoriesRequestSchema as z.ZodType),
    );
    expect(schemaProperties(topStoriesClientContracts.SelectTopStoriesResponseSchema)).toEqual(
      schemaProperties(topSource.SelectTopStoriesResponseSchema as z.ZodType),
    );
    expect(topStoriesClientContracts.TopStoriesPolicySchema.parse({})).toEqual(
      (topSource.TopStoriesPolicySchema as typeof topStoriesClientContracts.TopStoriesPolicySchema).parse({}),
    );
  });

  test("records story-clusters over leased loopback, creates missing leaf state dir, reuses drafts, and refuses escapes without poisoning health", async () => {
    const repoDir = await mkdtemp(join(tmpdir(), "cluster-record-route-"));
    const outsideDir = await mkdtemp(join(tmpdir(), "cluster-record-outside-"));
    try {
      await cp(join(ROOT, "config"), join(repoDir, "config"), { recursive: true });
      await mkdir(join(repoDir, "backend/var"), { recursive: true });
      await symlink(outsideDir, join(repoDir, "backend/var/symlink-state"), "junction");

      const settings = await loadClusterSettings(SETTINGS_PATH);
      const recipe = await loadClusterRecipe(ROOT, settings);
      const encoder = createDeterministicEncoder();
      const identity = { recipe_sha256: identifyClusterRecipe(recipe), score_sha256: "d".repeat(64), encoder: encoder.binding.encoder };
      const app = createClusterApp({
        settings,
        recipe,
        identity,
        encoder,
        lease: LEASE,
        root: repoDir,
      });

      const schemaRes = await app.fetch(new Request(`http://127.0.0.1:8797${SCHEMA_PATH}`, {
        method: "GET",
        headers: { host: "127.0.0.1:8797", [LEASE_HEADER]: LEASE },
      }));
      expect(schemaRes.status).toBe(200);
      const openapi = await schemaRes.json() as { paths: Record<string, unknown> };
      expect(openapi.paths[RECORD_STORY_CLUSTERS_PATH]).toBeDefined();

      const cutoff = `${DAY}T12:00:00Z`;
      const digestDay = {
        date: DAY,
        runs: [{ n: 1, run_id: `${DAY}-1` }],
        items: [{ item_id: "world-01", same_story_as: null }],
      };
      const digestJson = JSON.stringify(digestDay);
      const recordBody = {
        version: ASSEMBLE_STORY_DAY_VERSION,
        state_dir: "state",
        digest_json: digestJson,
        candidate: {
          version: "2026-12-06",
          accepted_base: "b".repeat(40),
          source_delivery: `${DAY}-1`,
          cutoff,
          admitted_fresh_keys: [],
          groups: [],
          active: { version: "2026-12-06", cutoff, clusters: [] },
          lifecycle: [],
        },
        previous: null,
        recipe_sha256: identity.recipe_sha256,
        identity: {
          run_id: `${DAY}-1`,
          attempt: 1,
          job: "assemble",
          shard: 0,
          producer: "utilities.digest_publish",
          git_sha: "a".repeat(40),
          pipeline_name: null,
          task_name: null,
        },
        max_lifecycle_entries: 16,
        completed_item_ids: ["world-01"],
        rollup: null,
        reuse_draft: false,
      };

      // Non-existent repoDir/state is created safely and writes verified Parquet.
      const firstRes = await app.fetch(new Request(`http://127.0.0.1:8797${RECORD_STORY_CLUSTERS_PATH}`, {
        method: "POST",
        headers: { host: "127.0.0.1:8797", "content-type": "application/json", [LEASE_HEADER]: LEASE },
        body: JSON.stringify(recordBody),
      }));
      expect(firstRes.status).toBe(200);
      const firstJson = await firstRes.json() as { status: string; state_rel_path: string; sha256: string };
      expect(firstJson.status).toBe("written");
      expect(firstJson.state_rel_path).toMatch(/^raw\/story-clusters\/2026\/12\/10\/[0-9a-f-]+\.parquet$/);
      const diskBytes = await readFile(join(repoDir, "state", firstJson.state_rel_path));
      expect(createHash("sha256").update(diskBytes).digest("hex")).toBe(firstJson.sha256);

      // Reusing draft returns status="reused" with identical path and sha256.
      const reuseRes = await app.fetch(new Request(`http://127.0.0.1:8797${RECORD_STORY_CLUSTERS_PATH}`, {
        method: "POST",
        headers: { host: "127.0.0.1:8797", "content-type": "application/json", [LEASE_HEADER]: LEASE },
        body: JSON.stringify({ ...recordBody, reuse_draft: true, observed_at_utc: `${DAY}T12:05:00Z` }),
      }));
      expect(reuseRes.status).toBe(200);
      const reuseJson = await reuseRes.json() as { status: string; state_rel_path: string; sha256: string };
      expect(reuseJson.status).toBe("reused");
      expect(reuseJson.state_rel_path).toBe(firstJson.state_rel_path);
      expect(reuseJson.sha256).toBe(firstJson.sha256);

      // Symlinked state_dir and mismatched recipe_sha256 return 422 INVALID_REQUEST without poisoning listener health.
      for (const badPatch of [
        { state_dir: "backend/var/symlink-state" },
        { recipe_sha256: "f".repeat(64) },
      ]) {
        const badRes = await app.fetch(new Request(`http://127.0.0.1:8797${RECORD_STORY_CLUSTERS_PATH}`, {
          method: "POST",
          headers: { host: "127.0.0.1:8797", "content-type": "application/json", [LEASE_HEADER]: LEASE },
          body: JSON.stringify({ ...recordBody, ...badPatch }),
        }));
        expect(badRes.status).toBe(422);
        expect(await badRes.json()).toEqual({ version: "2026-12-06", status: "refused", code: "INVALID_REQUEST" });
      }

      const healthRes = await app.fetch(new Request(`http://127.0.0.1:8797${HEALTH_PATH}`, {
        method: "GET",
        headers: { host: "127.0.0.1:8797", [LEASE_HEADER]: LEASE },
      }));
      expect(healthRes.status).toBe(200);
      expect(((await healthRes.json()) as { status: string }).status).toBe("ready");
    } finally {
      await rm(repoDir, { recursive: true, force: true });
      await rm(outsideDir, { recursive: true, force: true });
    }
  });

  test("resolves multi-revision compact containers at max(observation_revision) and refuses malformed Top-stories replies", async () => {
    const repoDir = await mkdtemp(join(tmpdir(), "cluster-multirev-and-top-refusals-"));
    try {
      await cp(join(ROOT, "config"), join(repoDir, "config"), { recursive: true });
      const baseRel = "backend/var/story-base-multirev";
      const baseAbs = join(repoDir, baseRel);
      const stateDir = join(baseAbs, "state");
      await mkdir(stateDir, { recursive: true });

      const settings = await loadClusterSettings(SETTINGS_PATH);
      const recipe = await loadClusterRecipe(ROOT, settings);
      const encoder = createDeterministicEncoder();
      const identity = { recipe_sha256: identifyClusterRecipe(recipe), score_sha256: "d".repeat(64), encoder: encoder.binding.encoder };

      const rev1Uuid = "aaaaaaaa-1111-5111-8111-111111111111";
      const rev2Uuid = "bbbbbbbb-2222-5222-8222-222222222222";
      const makeObs = (rev: number, cutoff: string, uuid: string) => AcceptedStoryClustersObservation.parse({
        version: "2026-12-07",
        date: YESTERDAY,
        observation_revision: rev,
        digest_revision: rev,
        digest_sha256: String(rev).repeat(64),
        assembly_git_sha: "a".repeat(40),
        accepted_base: "a".repeat(40),
        source_delivery: `${YESTERDAY}-${rev}`,
        recipe_sha256: identity.recipe_sha256,
        items_published: 1,
        items_grouping_eligible: 1,
        items_folded: 0,
        groups_with_folds: 0,
        largest_group_size: 0,
        active: {
          version: "2026-12-06",
          cutoff,
          clusters: [{
            cluster_id: uuid,
            keys: [{ canonical_key: deriveUrlKey(`https://example.test/rev-${rev}`), first_accepted_at: cutoff }],
            last_report_at: cutoff,
            expires_at: "2026-12-11T06:00:00Z",
          }],
        },
        lifecycle: [{
          cluster_id: uuid,
          state: "active",
          changed_at: cutoff,
          last_report_at: cutoff,
          expires_at: "2026-12-11T06:00:00Z",
          survivor_id: null,
        }],
      });

      const makeId = (rev: number) => RowIdentitySchema.parse({
        ledger: "story-clusters",
        covers: YESTERDAY,
        run_id: `${YESTERDAY}-${rev}`,
        attempt: 1,
        job: "assemble",
        pipeline_name: null,
        task_name: null,
        shard: 0,
        unit_id: createUnitId({
          ledger: "story-clusters",
          covers: YESTERDAY,
          runId: `${YESTERDAY}-${rev}`,
          job: "assemble",
          pipelineName: null,
          taskName: null,
          shard: 0,
          producer: "stages.assemble",
        }),
      });

      const packed = await persistLedger({
        ledger: "story-clusters",
        registryEntry: {
          name: "story-clusters",
          family: "story-clusters",
          lifecycle_status: "active",
          grain: "raw-and-compact",
          prefix: ["story-clusters"],
        },
        outputRoot: stateDir,
        ledgerSettings: { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" },
        rowContract: { schemaVersion: "2026-12-07", schema: AcceptedStoryClustersObservation },
        period: { tier: "compact", period: "daily", covers: YESTERDAY, builtFrom: 2 },
        writerContext: {
          run_id: `${DAY}-1`,
          attempt: 1,
          job: "run-tasks",
          pipeline_name: null,
          task_name: null,
          shard: 0,
          producer: "gardener",
          git_sha: "a".repeat(40),
        },
        rows: [
          { identity: makeId(1), row: makeObs(1, `${YESTERDAY}T09:00:00Z`, rev1Uuid) },
          { identity: makeId(2), row: makeObs(2, `${YESTERDAY}T18:00:00Z`, rev2Uuid) },
        ],
      });
      expect(packed.status).toBe("written");
      const packedBytes = await readFile(join(stateDir, packed.files[0]!.path));
      const indexDir = join(stateDir, "compact/story-clusters/index");
      await mkdir(indexDir, { recursive: true });
      await writeFile(
        join(indexDir, "daily.json"),
        JSON.stringify(CompactIndexSchema.parse({
          version: COMPACT_INDEX_VERSION,
          ledger: "story-clusters",
          period: "daily",
          entries: [{
            covers: YESTERDAY,
            rows: 2,
            bytes: packedBytes.byteLength,
            file_sha256: createHash("sha256").update(packedBytes).digest("hex"),
          }],
          coverage: [],
        })),
      );
      for (const period of ["monthly", "yearly"] as const) {
        await writeFile(
          join(indexDir, `${period}.json`),
          JSON.stringify(CompactIndexSchema.parse({
            version: COMPACT_INDEX_VERSION,
            ledger: "story-clusters",
            period,
            entries: [],
            coverage: [],
          })),
        );
      }

      const base = await resolveStoryBase({
        stateDir,
        configDir: join(repoDir, "config"),
        revision: "a".repeat(40),
        day: DAY,
        publishedWindowDays: 7,
        now: `${DAY}T12:00:00Z`,
        preparedCutoff: null,
        publish: true,
      });
      expect(base.previous?.observation_revision).toBe(2);
      expect(base.active.clusters.map(c => c.cluster_id)).toEqual([rev2Uuid]);

      // Verify Top-stories client refusals (HTTP 500, wrong date, folded/unknown item_id, oversized body, non-loopback origin) -> 503 TOP_STORIES_FAILED without poisoning health.
      let mockStatus = 500;
      let mockPayload: unknown = { error: "boom" };
      const stubServer = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: () => new Response(JSON.stringify(mockPayload), {
          status: mockStatus,
          headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
        }),
      });
      try {
        const stubOrigin = `http://127.0.0.1:${stubServer.port}`;
        const items = [
          makeStoryItem({
            item_id: "world-51",
            source_id: "feed-1",
            source_name: "One",
            title: "Parliament approves grid resilience pact",
            summary: "Lawmakers approved the grid resilience pact in plenary vote.",
          }),
          makeStoryItem({
            item_id: "world-52",
            source_id: "feed-2",
            source_name: "Two",
            title: "Parliament approves grid resilience pact",
            summary: "Officials confirmed passage of the grid resilience pact today.",
          }),
        ];
        const validTopReply = {
          version: "2026-12-28",
          algorithm: "centroid-cluster-and-watchlist",
          algorithm_version: "2026-12-28",
          date: DAY,
          leads: [{
            position: 1,
            item_id: "world-51",
            reason: "The lead story on our World desk.",
            reason_kind: "desk-fallback",
            reason_subject: null,
            section_id: "world",
            source_id: "feed-1",
            score: 0.3,
            rank_score: 1.2,
            reach_term: 0,
            today_term: 0,
            freshness_term: 0.15,
            article_term: 0.15,
            watched_term: 0,
            also_covered_by: 1,
            faithful_outlets_today: 2,
            newsrooms_today: 2,
            story_newsrooms: 2,
            age_hours: 2.0,
            freshness: 1.0,
            from_yesterday: false,
            from_desk_fallback: true,
            cluster_anchor_item_id: "world-51",
            primary_subject_id: null,
            matched_subjects: [],
          }],
          omitted: [],
          stats: {
            items_in: 2,
            eligible_items: 1,
            candidate_count: 1,
            selected_count: 1,
            real_reason_count: 0,
            from_yesterday_count: 0,
            yesterday_overflow_count: 0,
            under_leading_min: false,
            eligible_multi_outlet_clusters: 0,
            selected_multi_outlet_clusters: 0,
            omitted_band_low: 0,
            omitted_truncated: 0,
            omitted_clock_not_feed: 0,
            omitted_folded_into_cluster: 1,
            omitted_degenerate_text: 0,
            omitted_boilerplate_cluster: 0,
            omitted_no_reason: 0,
            omitted_desk_full: 0,
            omitted_source_cap: 0,
            omitted_cluster_cap: 0,
            omitted_subject_cap: 0,
            omitted_block_full: 0,
            cutoff_score: 0.3,
            best_uncapped_omitted_score: null,
            capped_above_cutoff_count: 0,
            best_capped_score: null,
          },
        };
        const makeAssemblePayload = (maxBytes = 65_536) => ({
          version: ASSEMBLE_STORY_DAY_VERSION,
          date: DAY,
          now: `${DAY}T12:00:00Z`,
          publish: false,
          accepted_base: "a".repeat(40),
          source_delivery: `${DAY}-1`,
          base_dir: baseRel,
          published_window_days: 7,
          items,
          fresh_item_ids: ["world-51", "world-52"],
          top_stories: {
            generated_at: `${DAY}T12:00:00Z`,
            watchlist: [],
            desk_names: { world: "World" },
            policy: {},
            request_timeout_ms: 5_000,
            max_response_bytes: maxBytes,
          },
        });

        for (const [origin, status, payload, maxBytes] of [
          [stubOrigin, 500, { error: "boom" }, 65_536],
          [stubOrigin, 200, { ...validTopReply, date: "2026-12-04" }, 65_536],
          [stubOrigin, 200, { ...validTopReply, leads: [{ ...validTopReply.leads[0]!, item_id: "world-99" }] }, 65_536],
          [stubOrigin, 200, { ...validTopReply, leads: [{ ...validTopReply.leads[0]!, item_id: "world-52" }] }, 65_536],
          [stubOrigin, 200, validTopReply, 64],
          ["http://192.168.1.5:8790", 200, validTopReply, 65_536],
        ] as const) {
          mockStatus = status;
          mockPayload = payload;
          const app = createClusterApp({
            settings,
            recipe,
            identity,
            encoder,
            lease: LEASE,
            root: repoDir,
            topStoriesOrigin: origin,
          });
          const res = await app.fetch(new Request(`http://127.0.0.1:8797${ASSEMBLE_STORY_DAY_PATH}`, {
            method: "POST",
            headers: { host: "127.0.0.1:8797", "content-type": "application/json", [LEASE_HEADER]: LEASE },
            body: JSON.stringify(makeAssemblePayload(maxBytes)),
          }));
          expect(res.status).toBe(503);
          expect(await res.json()).toEqual({ version: "2026-12-06", status: "refused", code: "TOP_STORIES_FAILED" });
          const health = await app.fetch(new Request(`http://127.0.0.1:8797${HEALTH_PATH}`, {
            method: "GET",
            headers: { host: "127.0.0.1:8797", [LEASE_HEADER]: LEASE },
          }));
          expect(((await health.json()) as { status: string }).status).toBe("ready");
        }
      } finally {
        await stubServer.stop(true);
      }
    } finally {
      await rm(repoDir, { recursive: true, force: true });
    }
  });
});
