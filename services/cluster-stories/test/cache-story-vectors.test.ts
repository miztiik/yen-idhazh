import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRootContext, deriveUrlKey } from "@idhazh/common-contracts";
import { expect, test } from "bun:test";
import {
  deriveVectorCacheKey,
  vectorCacheEntryPath,
  vectorCacheIndexPath,
} from "../src/cache-story-vectors";
import { createClusterApp } from "../src/create-cluster-app";
import {
  ArticleWindow,
  ClusterStoriesRequest,
  ClusterStoriesResult,
  Recipe,
  RecipeIdentity,
  Settings,
} from "../src/declare-cluster-contracts";
import type { Article, Placement } from "../src/declare-cluster-contracts";
import { CLUSTER_PATH, LEASE_HEADER } from "../src/declare-cluster-paths";
import { identifyClusterRecipe, loadClusterRecipe, loadClusterSettings } from "../src/load-cluster-settings";
import type { ClusterEncoder } from "../src/read-cluster-encoder";
import { representArticles } from "../src/represent-articles";

const ROOT = join(import.meta.dir, "../../..");
const SETTINGS_PATH = join(ROOT, "config/cluster-stories/settings.json");
const DAY = "2026-12-10";
const CUTOFF = `${DAY}T12:00:00Z`;

function deterministicVector(text: string, dimensions: number): number[] {
  const values = Array<number>(dimensions).fill(0);
  let hash = 2166136261;
  for (let idx = 0; idx < text.length; idx++) {
    hash ^= text.charCodeAt(idx);
    hash = Math.imul(hash, 16777619) >>> 0;
    values[idx % dimensions] = (values[idx % dimensions] ?? 0) + ((hash % 2000) - 1000) / 1000;
  }
  values[0] = (values[0] ?? 0) + 1;
  return values;
}

function createCountingEncoder(overrides: {
  presetSha256?: string;
  dimensions?: number;
  skipSubstring?: string;
} = {}) {
  const dimensions = overrides.dimensions ?? 768;
  const encoderIdentity = {
    model_id: "owner/story-encoder",
    revision: "a".repeat(40),
    preset_sha256: overrides.presetSha256 ?? "b".repeat(64),
    runtime: "transformers-js-onnx-fp32" as const,
    dimensions: 768 as const,
    max_tokens: 2048,
  };
  let forwards = 0;
  let calls = 0;
  const encoder: ClusterEncoder = {
    binding: {
      version: "2026-12-08",
      origin: "http://127.0.0.1:8796",
      pid: 42,
      lease: "aa".repeat(32),
      preset_file: "config/text-encoder/presets/embeddinggemma-2-onnx-fp32.json",
      encoder: encoderIdentity,
      request_timeout_ms: 30000,
      max_response_bytes: 8388608,
    },
    bodyBytes: 1048576,
    batchTexts: 8,
    async encode(texts) {
      calls++;
      return texts.map(text => {
        if (overrides.skipSubstring && text.includes(overrides.skipSubstring)) {
          return { status: "skipped" as const, code: "TOKEN_LIMIT" as const, tokens_in: 4096 };
        }
        forwards++;
        return {
          status: "encoded" as const,
          tokens_in: Math.max(1, text.split(/\s+/u).length),
          vector: deterministicVector(text, dimensions),
        };
      });
    },
  };
  return { encoder, getForwards: () => forwards, getCalls: () => calls };
}

function makePlacement(id: string, title: string, summary: string, overrides: Partial<Article> = {}): Placement {
  return {
    day: DAY,
    article: {
      item_id: id,
      vertical: id.split("-")[0]!,
      source_url: `https://example.test/${id}`,
      source_id: `feed-${id}`,
      source_name: `Outlet ${id}`,
      title,
      summary,
      published_at: `${DAY}T08:00:00Z`,
      time_source: "feed",
      band: "high",
      truncated: false,
      rank_score: 1,
      introduced_by_run: 1,
      carried_by: 1,
      ...overrides,
    },
  };
}

async function withTempCacheDir<T>(run: (cacheDir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "cluster-vector-cache-"));
  try {
    return await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("reuses content-addressed vectors with zero new forwards on unchanged rerun and invalidates on identity or role change", async () => {
  const settings = await loadClusterSettings(SETTINGS_PATH);
  const recipe = await loadClusterRecipe(ROOT, settings);
  const articles = [
    makePlacement("world-01", "Port strike ends in Rotterdam", "Dockworkers approved a three-year wage deal."),
    makePlacement("world-02", "Rotterdam port operations resume", "Union members ratified the 14 percent pay settlement."),
  ];
  const window = ArticleWindow.parse({ date: DAY, cutoff: CUTOFF, articles });
  const operation = createRootContext();

  await withTempCacheDir(async cacheDir => {
    const firstHarness = createCountingEncoder();
    const first = await representArticles(
      window, recipe, settings, firstHarness.encoder, operation, Infinity, new AbortController().signal, cacheDir,
    );
    expect(firstHarness.getForwards()).toBe(4);
    expect(firstHarness.getCalls()).toBe(1);
    expect(first.vectorCacheHits).toBe(0);

    // Second call with identical texts and encoder identity performs zero new forwards.
    const second = await representArticles(
      window, recipe, settings, firstHarness.encoder, operation, Infinity, new AbortController().signal, cacheDir,
    );
    expect(firstHarness.getForwards()).toBe(4);
    expect(firstHarness.getCalls()).toBe(1);
    expect(second.vectorCacheHits).toBe(4);
    expect(second.fullVectors).toEqual(first.fullVectors);
    expect(second.titleVectors).toEqual(first.titleVectors);

    // Role separation: full vs title keys never collide even if raw text strings were identical.
    const encId = firstHarness.encoder.binding.encoder;
    expect(deriveVectorCacheKey(encId, "full", "Same text"))
      .not.toBe(deriveVectorCacheKey(encId, "title", "Same text"));

    // Changing one article's summary re-encodes only that single full vector; the other 3 slots hit cache.
    const editedWindow = ArticleWindow.parse({
      date: DAY,
      cutoff: CUTOFF,
      articles: [
        articles[0]!,
        makePlacement("world-02", "Rotterdam port operations resume", "Updated terminal throughput figures arrived."),
      ],
    });
    const partial = await representArticles(
      editedWindow, recipe, settings, firstHarness.encoder, operation, Infinity, new AbortController().signal, cacheDir,
    );
    expect(firstHarness.getForwards()).toBe(5);
    expect(partial.vectorCacheHits).toBe(3);

    // Rotating encoder preset_sha256 invalidates all cached entries cleanly.
    const rotatedHarness = createCountingEncoder({ presetSha256: "c".repeat(64) });
    const rotated = await representArticles(
      window, recipe, settings, rotatedHarness.encoder, operation, Infinity, new AbortController().signal, cacheDir,
    );
    expect(rotatedHarness.getForwards()).toBe(4);
    expect(rotated.vectorCacheHits).toBe(0);
  });
});

test("enforces max_vector_cache_entries LRU cap, respects 0 disable knob, and degrades on corrupt entries", async () => {
  const baseSettings = await loadClusterSettings(SETTINGS_PATH);
  const baseRecipe = await loadClusterRecipe(ROOT, baseSettings);
  const fullOnlyRecipe: Recipe = { ...baseRecipe, policy: { ...baseRecipe.policy, use_title_vectors: false } };
  const operation = createRootContext();

  // Substitution test: max_vector_cache_entries = 0 performs zero disk writes or hits.
  await withTempCacheDir(async disabledDir => {
    const disabledSettings: Settings = { ...baseSettings, max_vector_cache_entries: 0 };
    const harness = createCountingEncoder();
    const window = ArticleWindow.parse({
      date: DAY, cutoff: CUTOFF,
      articles: [makePlacement("world-01", "Headline A", "Summary A.")],
    });
    await representArticles(
      window, fullOnlyRecipe, disabledSettings, harness.encoder, operation, Infinity, new AbortController().signal, disabledDir,
    );
    const second = await representArticles(
      window, fullOnlyRecipe, disabledSettings, harness.encoder, operation, Infinity, new AbortController().signal, disabledDir,
    );
    expect(harness.getForwards()).toBe(2);
    expect(second.vectorCacheHits).toBe(0);
    expect(await Bun.file(vectorCacheIndexPath(disabledDir)).exists()).toBe(false);
  });

  // Bounded LRU eviction with max_vector_cache_entries = 2 and corrupt-entry recovery:
  await withTempCacheDir(async cacheDir => {
    const cappedSettings: Settings = { ...baseSettings, max_vector_cache_entries: 2 };
    const harness = createCountingEncoder({ skipSubstring: "OVER_TOKEN_BUDGET" });
    const encId = harness.encoder.binding.encoder;

    const itemA = makePlacement("world-01", "Headline A", "Summary A.");
    const itemB = makePlacement("world-02", "Headline B", "Summary B.");
    const itemC = makePlacement("world-03", "Headline C", "Summary C.");
    const itemSkipped = makePlacement("world-04", "Headline Skip", "Summary OVER_TOKEN_BUDGET.");

    const keyA = deriveVectorCacheKey(encId, "full", "Headline A. Summary A.");
    const keyB = deriveVectorCacheKey(encId, "full", "Headline B. Summary B.");
    const keyC = deriveVectorCacheKey(encId, "full", "Headline C. Summary C.");
    const keySkipped = deriveVectorCacheKey(encId, "full", "Headline Skip. Summary OVER_TOKEN_BUDGET.");

    // Seed [A, B] + skipped item; skipped item is never cached.
    await representArticles(
      ArticleWindow.parse({ date: DAY, cutoff: CUTOFF, articles: [itemA, itemB, itemSkipped] }),
      fullOnlyRecipe, cappedSettings, harness.encoder, operation, Infinity, new AbortController().signal, cacheDir,
    );
    expect(await Bun.file(vectorCacheEntryPath(cacheDir, keyA)).exists()).toBe(true);
    expect(await Bun.file(vectorCacheEntryPath(cacheDir, keyB)).exists()).toBe(true);
    expect(await Bun.file(vectorCacheEntryPath(cacheDir, keySkipped)).exists()).toBe(false);

    // Touch A so A becomes newer than B, then insert C -> B is evicted, A and C remain.
    const hitA = await representArticles(
      ArticleWindow.parse({ date: DAY, cutoff: CUTOFF, articles: [itemA] }),
      fullOnlyRecipe, cappedSettings, harness.encoder, operation, Infinity, new AbortController().signal, cacheDir,
    );
    expect(hitA.vectorCacheHits).toBe(1);

    await representArticles(
      ArticleWindow.parse({ date: DAY, cutoff: CUTOFF, articles: [itemC] }),
      fullOnlyRecipe, cappedSettings, harness.encoder, operation, Infinity, new AbortController().signal, cacheDir,
    );
    expect(await Bun.file(vectorCacheEntryPath(cacheDir, keyA)).exists()).toBe(true);
    expect(await Bun.file(vectorCacheEntryPath(cacheDir, keyB)).exists()).toBe(false);
    expect(await Bun.file(vectorCacheEntryPath(cacheDir, keyC)).exists()).toBe(true);
    const indexJson = JSON.parse(await readFile(vectorCacheIndexPath(cacheDir), "utf8")) as { keys: string[] };
    expect(indexJson.keys).toEqual([keyA, keyC]);

    // Corrupting entry A degrades to a cache miss and heals the entry atomically without failing.
    await writeFile(vectorCacheEntryPath(cacheDir, keyA), "{corrupt-json", "utf8");
    const forwardsBeforeHeal = harness.getForwards();
    const healed = await representArticles(
      ArticleWindow.parse({ date: DAY, cutoff: CUTOFF, articles: [itemA] }),
      fullOnlyRecipe, cappedSettings, harness.encoder, operation, Infinity, new AbortController().signal, cacheDir,
    );
    expect(healed.vectorCacheHits).toBe(0);
    expect(harness.getForwards()).toBe(forwardsBeforeHeal + 1);
    expect(healed.fullVectors.has("world-01")).toBe(true);
    expect(await Bun.file(vectorCacheEntryPath(cacheDir, keyA)).exists()).toBe(true);
  });
});

test("wires diagnostics and vector_cache_hits through createClusterApp without leaking content", async () => {
  const settings = await loadClusterSettings(SETTINGS_PATH);
  const recipe = await loadClusterRecipe(ROOT, settings);
  const harness = createCountingEncoder();
  const identity = RecipeIdentity.parse({
    recipe_sha256: identifyClusterRecipe(recipe),
    score_sha256: "d".repeat(64),
    encoder: harness.encoder.binding.encoder,
  });
  const lease = "ab".repeat(settings.lease_bytes);

  await withTempCacheDir(async cacheDir => {
    const app = createClusterApp({ settings, recipe, identity, encoder: harness.encoder, lease, cacheDir });
    const a1 = makePlacement("world-01", "Central bank lifts rate", "Committee voted for a hike.");
    const a2 = makePlacement("world-02", "Central bank lifts rate", "Policy board raised the rate.");
    const payload = ClusterStoriesRequest.parse({
      date: DAY,
      cutoff: CUTOFF,
      articles: [a1, a2],
      uuid: {
        accepted_base: "base-sha",
        source_delivery: "delivery-1",
        cutoff: CUTOFF,
        admitted_fresh_keys: [deriveUrlKey(a1.article.source_url), deriveUrlKey(a2.article.source_url)].sort(),
        accepted: { cutoff: CUTOFF, clusters: [] },
      },
    });
    const makeRequest = () => new Request(`http://127.0.0.1:${settings.host.listener.port}${CLUSTER_PATH}`, {
      method: "POST",
      headers: {
        host: `127.0.0.1:${settings.host.listener.port}`,
        "content-type": "application/json",
        [LEASE_HEADER]: lease,
      },
      body: JSON.stringify(payload),
    });

    const firstReply = await app.fetch(makeRequest());
    expect(firstReply.status).toBe(200);
    const firstResult = ClusterStoriesResult.parse(await firstReply.json());
    expect(firstResult.diagnostics.vector_cache_hits).toBe(0);
    expect(firstResult.diagnostics.merges_by_trigger.headline).toBe(1);
    expect(firstResult.diagnostics.encode_elapsed_ms).toBeGreaterThanOrEqual(0);
    expect(firstResult.diagnostics.cluster_elapsed_ms).toBeGreaterThanOrEqual(0);

    const secondReply = await app.fetch(makeRequest());
    expect(secondReply.status).toBe(200);
    const secondResult = ClusterStoriesResult.parse(await secondReply.json());
    expect(secondResult.diagnostics.vector_cache_hits).toBe(4);
    expect(secondResult.clusters).toEqual(firstResult.clusters);
    expect(secondResult.candidate).toEqual(firstResult.candidate);
    expect(harness.getForwards()).toBe(3); // 2 distinct full texts + 1 distinct shared headline.
    await app.close();
  });
});
