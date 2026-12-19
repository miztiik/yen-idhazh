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
import { AT, DATE, selectedArticle, selection, shard, workerPayloads } from "./read-worker-fixtures";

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
      selection: selection([article]), dispatchCount: 1, accountingDate: DATE,
      completedShards: [shard(0, workerPayloads(article))],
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
    const record = RunRecordSchema.parse({
      run_id: `${DATE}-17`, n: 1, started_at: AT, completed_at: AT, status: "completed",
      commit_sha: "a".repeat(40), runner: "test", items_planned: 1, items_succeeded: 1,
      items_failed: 0, site_bytes: 0, site_files: 0,
      models: [{ role: "summarize", model_ref: {
        id: "summary-model", repo: "example", file: "model", quantisation: "test",
      } }],
    });
    const {
      run_id: _id, n: _n, status: _status, items_planned: _planned,
      items_succeeded: _succeeded, items_failed: _failed, items_skipped: _skipped,
      items_routed: _routed, items_prefiltered: _prefiltered, route_ms: _route,
      charts_drafted: _drafted, chart_evidence: _evidence, ...manifestRecord
    } = record;
    const operation = createRootContext();
    const search = {
      root, run: { run_id: admission.workers.selection.run_id, attempt: 1, started_at: AT, context: operation },
      operation, encoder: { model_id: modelId },
    };
    const input = {
      admission,
      base: {
        day: null, fragments: [], manifest: null, publishedUrlKeys: new Set<string>(), monthDays: [],
        chartPaths: new Set<string>(), scoreRows: [], healthRows: [],
      },
      assembly: {
        ...settings, retainedFragment: fragment, leads: [],
        projectedStoryFields: {
          [article.item_id]: { same_story_as: null, also_covered_by: null, also_ran_earlier: [] },
        },
      },
      search,
      manifestRecord,
      signal: new AbortController().signal,
    };
    const result = await publishDigestDay(input);
    expect(result.search?.status).toBe("retained");
    expect(result.assembly.day?.embeddings?.vectors[article.item_id]).toBe(vector);
    expect(result.manifest?.runs[0]?.items_succeeded).toBe(1);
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
  const {
    run_id: _id, n: _n, status: _status, items_planned: _planned,
    items_succeeded: _succeeded, items_failed: _failed, items_skipped: _skipped,
    items_routed: _routed, items_prefiltered: _prefiltered, route_ms: _route,
    charts_drafted: _drafted, chart_evidence: _evidence, ...manifestRecord
  } = saved;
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
    manifestRecord,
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
