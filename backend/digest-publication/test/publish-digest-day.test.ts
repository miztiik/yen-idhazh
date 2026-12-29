/** Does the candidate leave duplicate editions alone and refuse incomplete projection? */
import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createRootContext } from "@idhazh/common-contracts";
import { DigestDaySchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { RunRecordSchema } from "../../../packages/common-contracts/src/schemas/digest-run-manifest.schema";
import { admitDigestInput } from "../src/admit-digest-input";
import { assembleDigestDay } from "../src/assemble-digest-day";
import { publishDigestDay } from "../src/publish-digest-day";
import { AT, DATE, digestManifestInput, pipelineInputs, selectedArticle, selection, shard, workerPayloads } from "./read-worker-fixtures";

test("rebuilds retained output and rejects incomplete or duplicate-only changes", async () => {
  const duplicate = selectedArticle(1);
  const fresh = selectedArticle(2);
  const day = DigestDaySchema.parse({
    date: DATE, generated_at: AT, partial: false, items_planned: 1, items_failed: 0,
    runs: [{ n: 1, at: AT, run_id: `${DATE}-9`, completed_at: AT, items_added: 1 }],
    items: [{
      item_id: duplicate.item_id, title: duplicate.title, source_url: duplicate.canonical_url,
      source_id: duplicate.feed_id, source_name: "News", summary: "A report.",
      section_id: "world", tags: [], band: "medium", introduced_by_run: 1,
    }],
  });

  async function checkRetained() {
    const article = selectedArticle(1);
    const admission = admitDigestInput({
      source: { runId: "17", attempt: 1, revision: "a".repeat(40) },
      selection: { ...selection([article]), evaluated_at: `${DATE}T07:00:00.123Z` },
      dispatchCount: 3, accountingDate: DATE,
      completedShards: [shard(0, workerPayloads(article, { evaluation: 0.8 }))],
    });
    const root = fileURLToPath(new URL("../../../", import.meta.url));
    const config = JSON.parse(await readFile(new URL("../../../config/idhazh.json", import.meta.url), "utf8"));
    const modelId: string = config.classification_encoding.model_id;
    const vector = Buffer.alloc(384, 17).toString("base64");
    const settings = {
      completedAt: AT, sourceNames: {}, verticalNames: {},
      legacyPlacement: { head_items: 20, max_desk_in_head: 5, head_no_repeat: 10 },
      deskBounds: {}, bandThresholds: { band_high_min: 0.8, band_medium_min: 0.5 },
      retentionWindowMonths: -1,
    };
    const fragment = assembleDigestDay({
      ...settings, workers: admission.workers, acceptedFragments: [], publishedUrlKeys: new Set(),
      embeddings: { model_id: modelId, dimensions: 384, dtype: "int8", vectors: { [article.item_id]: vector } },
    }).fragment;
    if (fragment === null) throw new Error("expected an admitted fragment");
    const operation = createRootContext();
    const search = {
      root, run: { run_id: admission.workers.selection.run_id, attempt: 1, started_at: AT, context: operation },
      operation, encoder: { model_id: modelId },
    };
    const manifest = digestManifestInput();
    const input = {
      admission,
      base: {
        day: null, fragments: [], manifest: null, publishedUrlKeys: new Set<string>(), monthDays: [],
        chartPaths: new Set<string>(), scoreRows: [], healthRows: [],
      },
      assembly: {
        ...settings, retainedFragment: fragment, leads: [],
        projectedStoryFields: {
          [article.item_id]: {
            same_story_as: null, also_covered_by: null, also_ran_earlier: [], newsrooms_previous_day: null,
            story_newsrooms: null,
          },
        },
      },
      search,
      manifest: { ...manifest, settings: { ...manifest.settings, model: { ...manifest.settings.model, sha256: null } } },
      signal: new AbortController().signal,
    };
    const result = await publishDigestDay(input);
    expect(result.search?.status).toBe("retained");
    expect(result.assembly.day?.embeddings?.vectors[article.item_id]).toBe(vector);
    expect(result.manifest?.runs[0]).toMatchObject({
      items_succeeded: 1, shards: 3, started_at: `${DATE}T07:00:00Z`, completed_at: AT,
      commit_sha: admission.source.revision, inputs: pipelineInputs(),
      scorer_version: "scorer-v1", evaluation_enabled: true, evaluation_sampled: true,
      rank_version: `selected-articles-${admission.workers.selection.schema_version}-0-to-1`,
      site_bytes: Buffer.byteLength(result.assembly.dayJson!), site_files: 1,
    });
    expect(result.manifestJson).toContain('"--slot-prompt-similarity": 1.0');
    expect(result.manifest?.runs[0]?.models[0]?.model_ref.sha256).toBe(pipelineInputs().model_sha256);
    await expect(publishDigestDay({
      ...input, manifest: { ...input.manifest, settings: {
        ...input.manifest.settings, model: { ...input.manifest.settings.model, sha256: "b".repeat(64) },
      } },
    })).rejects.toThrow("model differs from recorded Work inputs");
    expect(result.metrics?.items_published).toBe(1);
    expect(result.index?.index.entries[0]?.vector).toBe(0);
    expect(result.index?.vectors).toEqual(new Uint8Array(Buffer.alloc(384, 17)));

    const old = selectedArticle(2);
    const oldDay = DigestDaySchema.parse({
      date: DATE, generated_at: AT, partial: false, items_planned: 1, items_failed: 0,
      runs: [{ n: 1, at: AT, run_id: null, completed_at: null, items_added: 1 }],
      items: [{
        item_id: old.item_id, title: old.title, source_url: old.canonical_url,
        source_id: old.feed_id, source_name: "News", summary: "An earlier report.",
        section_id: "world", tags: [], band: "medium", introduced_by_run: 1,
        updated_at: AT, updated_by_run: 1,
      }],
    });
    const acceptedFragment = { ...fragment, run_id: `${DATE}-9` };
    const legacy = await publishDigestDay({
      ...input,
      base: { ...input.base, day: oldDay, fragments: [acceptedFragment] },
      assembly: { ...settings, retainedFragment: fragment },
      manifest: { ...input.manifest, inventory: { ...input.manifest.inventory,
        dayFileSizes: new Map([[`digest/${DATE.replaceAll("-", "/")}/digest.json`, 44]]),
      } },
    });
    expect(legacy.assembly.day).toEqual(oldDay);
    expect(legacy.assembly.dayJson).toBeNull();
    expect(legacy.assembly.itemsPublished).toBe(0);
    expect(legacy.assembly.fragment?.items.map(item => item.item_id)).toEqual([article.item_id]);
    expect(legacy.assembly.fragment?.embeddings?.vectors[article.item_id]).toBe(vector);
    expect(legacy.assembly.chartWrites).toEqual([]);
    expect(acceptedFragment.items.map(item => item.item_id)).toEqual([article.item_id]);
    expect(legacy.manifest?.runs[0]?.n).toBe(2);
    expect(legacy.index?.index.entries.map(entry => entry.item_id)).toEqual([old.item_id]);
    const duplicated = await publishDigestDay({
      ...input,
      base: { ...input.base, day: { ...oldDay, items: [{
        ...oldDay.items[0]!, item_id: article.item_id, source_url: article.canonical_url,
      }] } },
      assembly: settings,
      search: null,
    });
    expect(duplicated.assembly.changed).toBe(false);
    expect(duplicated.assembly.itemsSkipped).toBe(1);
    expect(duplicated.assembly.fragment).toBeNull();
  }
  const saved = RunRecordSchema.parse({
    run_id: `${DATE}-9`, n: 1, started_at: AT, completed_at: AT, status: "completed",
    commit_sha: "a".repeat(40), runner: "test", items_planned: 1, items_succeeded: 1,
    items_failed: 0, site_bytes: 0, site_files: 0,
  });
  const admit = (articles: typeof duplicate[]) => admitDigestInput({
    source: { runId: "17", attempt: 1, revision: "a".repeat(40) },
    selection: selection(articles), dispatchCount: 1, accountingDate: DATE,
    completedShards: [shard(0, articles.flatMap(article => workerPayloads(article)))],
  });
  const input = {
    admission: admit([duplicate]),
    base: {
      day, fragments: [{
        date: DATE, run_id: `${DATE}-9`, completed_at: AT, items: day.items,
        items_planned: 1, failed_item_ids: [], embeddings: null,
      }], manifest: { date: DATE, runs: [saved] },
      publishedUrlKeys: new Set<string>(), monthDays: [], chartPaths: new Set<string>(),
      scoreRows: [], healthRows: [],
    },
    assembly: {
      completedAt: AT, sourceNames: {}, verticalNames: {},
      legacyPlacement: { head_items: 20, max_desk_in_head: 5, head_no_repeat: 10 },
      deskBounds: {}, bandThresholds: { band_high_min: 0.8, band_medium_min: 0.5 },
      retentionWindowMonths: -1,
    },
    search: null,
    manifest: digestManifestInput(),
    signal: new AbortController().signal,
  };
  const result = await publishDigestDay(input);
  expect(result.assembly.changed).toBe(false);
  expect(result.assembly.itemsSkipped).toBe(1);
  expect(result.assembly.day).toEqual(day);
  expect(result.assembly.fragment).toBeNull();
  await expect(publishDigestDay({ ...input, admission: admit([duplicate, fresh]) }))
    .rejects.toThrow("Story projection");
  await checkRetained();
});

test("keeps chart bytes for folded items still named by the day", async () => {
  const anchor = selectedArticle(1);
  const folded = selectedArticle(2);
  const articles = [anchor, folded];
  const admission = admitDigestInput({
    source: { runId: "17", attempt: 1, revision: "a".repeat(40) },
    selection: selection(articles), dispatchCount: 1, accountingDate: DATE,
    completedShards: [shard(0, articles.flatMap(article => workerPayloads(article, { chart: true })))],
  });
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const config = JSON.parse(await readFile(new URL("../../../config/idhazh.json", import.meta.url), "utf8"));
  const modelId: string = config.classification_encoding.model_id;
  const vector = Buffer.alloc(384, 17).toString("base64");
  const settings = {
    completedAt: AT, sourceNames: {}, verticalNames: {},
    legacyPlacement: { head_items: 20, max_desk_in_head: 5, head_no_repeat: 10 },
    deskBounds: {}, bandThresholds: { band_high_min: 0.8, band_medium_min: 0.5 },
    retentionWindowMonths: -1,
  };
  const fragment = assembleDigestDay({
    ...settings, workers: admission.workers, acceptedFragments: [], publishedUrlKeys: new Set(),
    embeddings: {
      model_id: modelId, dimensions: 384, dtype: "int8",
      vectors: { [anchor.item_id]: vector, [folded.item_id]: vector },
    },
  }).fragment;
  if (fragment === null) throw new Error("expected an admitted fragment");
  const operation = createRootContext();
  const result = await publishDigestDay({
    admission,
    base: {
      day: null, fragments: [], manifest: null, publishedUrlKeys: new Set(), monthDays: [],
      chartPaths: new Set(), scoreRows: [], healthRows: [],
    },
    assembly: {
      ...settings, retainedFragment: fragment, leads: [],
      projectedStoryFields: {
        [anchor.item_id]: {
          same_story_as: null, also_covered_by: 1, also_ran_earlier: [], newsrooms_previous_day: 2, story_newsrooms: 3,
        },
        [folded.item_id]: {
          same_story_as: anchor.item_id, also_covered_by: 1, also_ran_earlier: [], newsrooms_previous_day: null,
          story_newsrooms: null,
        },
      },
    },
    search: {
      root, run: { run_id: admission.workers.selection.run_id, attempt: 1, started_at: AT, context: operation },
      operation, encoder: { model_id: modelId },
    },
    manifest: digestManifestInput(),
    signal: new AbortController().signal,
  });
  expect(result.assembly.day?.items.find(item => item.item_id === folded.item_id)?.same_story_as).toBe(anchor.item_id);
  expect(result.assembly.day?.items.find(item => item.item_id === anchor.item_id)?.newsrooms_previous_day).toBe(2);
  expect(result.assembly.day?.items.find(item => item.item_id === anchor.item_id)?.story_newsrooms).toBe(3);
  for (const article of articles) {
    const visual = admission.workers.items.find(item => item.selected.item_id === article.item_id)?.visual;
    const chart = result.assembly.chartWrites.find(write => write.path === visual?.data_path);
    if (!visual || visual.spec === null || !chart) throw new Error("Declared chart bytes are missing");
    expect(Buffer.from(chart.bytes).toString("utf8")).toBe(visual.spec);
  }
});
