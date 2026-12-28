/** Does a fresh publication retain its day when the configured model is absent? */
import { expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRootContext } from "@idhazh/common-contracts";
import { admitDigestInput } from "../src/admit-digest-input";
import { publishDigestDay } from "../src/publish-digest-day";
import { AT, DATE, digestManifestInput, selectedArticle, selection, shard, workerPayloads } from "./read-worker-fixtures";

const root = fileURLToPath(new URL("../../../", import.meta.url));

test("publishes without new vectors when the native encoder assets are unavailable", async () => {
    const isolated = await mkdtemp(join(process.cwd(), ".missing-search-assets-"));
    try {
      await mkdir(join(isolated, "config", "text-encoder"), { recursive: true });
      for (const path of ["idhazh.json", "hono-server.json", "text-encoder/search-settings.json"]) {
        await copyFile(join(root, "config", path), join(isolated, "config", path));
      }
      const config = JSON.parse(await readFile(join(isolated, "config", "idhazh.json"), "utf8"));
      const encoder = config.classification_encoding as { model_id: string };
    const article = selectedArticle(1);
    const admission = admitDigestInput({
      source: { runId: "17", attempt: 1, revision: "a".repeat(40) },
      selection: selection([article]), dispatchCount: 1, accountingDate: DATE,
      completedShards: [shard(0, workerPayloads(article))],
    });
    const operation = createRootContext();
    const result = await publishDigestDay({
      admission,
      base: {
        day: null, fragments: [], manifest: null, publishedUrlKeys: new Set<string>(), monthDays: [],
        chartPaths: new Set<string>(), scoreRows: [], healthRows: [],
      },
      assembly: {
        completedAt: AT, sourceNames: {}, verticalNames: {},
        legacyPlacement: { head_items: 20, max_desk_in_head: 5, head_no_repeat: 10 },
        deskBounds: {}, bandThresholds: { band_high_min: 0.8, band_medium_min: 0.5 },
        retentionWindowMonths: -1, leads: [],
        projectedStoryFields: {
          [article.item_id]: {
            same_story_as: null, also_covered_by: null, also_ran_earlier: [], newsrooms_previous_day: null,
            story_newsrooms: null,
          },
        },
      },
      search: {
        root: isolated, operation, encoder: { model_id: encoder.model_id },
        run: { run_id: admission.workers.selection.run_id, attempt: 1, started_at: AT, context: operation },
      },
      manifest: digestManifestInput(),
      signal: new AbortController().signal,
    });
    expect(result.search?.status).toBe("unavailable");
    expect(result.assembly.day?.items.map(item => item.item_id)).toEqual([article.item_id]);
    expect(result.assembly.fragment?.embeddings).toBeNull();
    expect(result.index?.index.entries[0]?.vector).toBeNull();
    } finally {
      await rm(isolated, { recursive: true, force: true });
    }
});
