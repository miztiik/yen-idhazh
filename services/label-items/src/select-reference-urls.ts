/** Which balanced sample does a finished collection give, one outlet at a time? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { z } from "zod";
import { ReferenceSelectionRowSchema } from "./declare-reference-rows";
import type { ReferenceExtractionRow, ReferenceGroupBySchema, ReferenceLocalConfig } from "./declare-reference-rows";
import { extractionDir } from "./export-reference-urls";
import { field, report } from "./format-report";
import type { Report } from "./format-report";
import { ARTICLES_FILE, METADATA_FILE, readExtractionRows, readTextIfPresent } from "./read-reference-files";
import { compareCodePoints } from "./split-article-text";
import { tally, writeReferenceCollection } from "./write-reference-collection";
import { pathUnder, sha256Hex, shownPath } from "./write-reference-files";

export const cleanedDir = (datasetDir: string, cleanId: string) => join(datasetDir, "cleaned", cleanId);

/** One article per group per round up to the target, then what short groups left goes to the others. */
export function allocate(
  pools: ReadonlyMap<string, readonly string[]>, target: number, cap: number, fill: boolean,
): Map<string, string[]> {
  const names = [...pools.keys()].sort(compareCodePoints);
  const taken = new Map<string, string[]>(names.map(name => [name, []]));
  let total = 0;
  const rounds = (ceiling: number) => {
    let moved = true;
    while (moved && total < cap) {
      moved = false;
      for (const name of names) {
        if (total >= cap) return;
        const pool = pools.get(name)!;
        const held = taken.get(name)!;
        if (held.length >= ceiling || held.length >= pool.length) continue;
        held.push(pool[held.length]!);
        total += 1;
        moved = true;
      }
    }
  };
  rounds(target);
  if (fill) rounds(Math.max(0, ...[...pools.values()].map(pool => pool.length)));
  return taken;
}

function groupOf(record: ReferenceExtractionRow, by: z.infer<typeof ReferenceGroupBySchema>): string {
  return by === "publisher" ? record.publisher : by === "source_domain" ? record.source_domain : record.host;
}

export async function selectReferenceUrls(input: {
  root: string; datasetDir: string; local: ReferenceLocalConfig; runId: string; selectionId: string;
  cleanId: string | null;
}): Promise<Report> {
  const source = join(
    input.cleanId ? cleanedDir(input.datasetDir, input.cleanId) : extractionDir(input.datasetDir, input.runId),
    ARTICLES_FILE,
  );
  if (await readTextIfPresent(source) === null) {
    return report([`no collection at ${shownPath(input.root, source)}. Run \`export-urls\` first`], 1);
  }
  const records = await readExtractionRows(source);
  const { group_by: by, rows_per_domain_target: target, rows_max, fill_shortfall } = input.local.selection;
  // Every group counts, including one with no article: its places are what filling moves elsewhere.
  const usable = new Map<string, ReferenceExtractionRow[]>(records.map(record => [groupOf(record, by), []]));
  const seen = new Set<string>();
  for (const record of [...records].sort((a, b) => compareCodePoints(a.url_key, b.url_key))) {
    if (record.status !== "ok" || seen.has(record.url_key)) continue;
    seen.add(record.url_key);
    usable.get(groupOf(record, by))!.push(record);
  }
  const requested = Math.min(rows_max, target * usable.size);
  const chosen = allocate(
    new Map([...usable].map(([name, pool]) => [name, pool.map(record => record.url_key)])),
    target, requested, fill_shortfall,
  );
  const byKey = new Map([...usable.values()].flat().map(record => [record.url_key, record]));
  const rows = [...chosen.values()].flat().map(urlKey => {
    const record = byKey.get(urlKey)!;
    return ReferenceSelectionRowSchema.parse({
      url_key: record.url_key, source_url: record.source_url, canonical_url: record.canonical_url,
      source_domain: record.source_domain, host: record.host, publisher: record.publisher, vertical: record.vertical,
      article_sha256: record.article_sha256,
    });
  });
  const targetDir = join(input.datasetDir, "selections", input.selectionId);
  const targetPath = join(targetDir, "urls.json");
  const sourceDigest = sha256Hex(await readFile(source));
  const { meta } = await writeReferenceCollection({
    root: input.root, phase: "selection", inputPath: source, outputPath: targetPath,
    metadataPath: join(targetDir, METADATA_FILE), rows, rowSchema: ReferenceSelectionRowSchema, settings: input.local,
    totals: written => {
      const selected = tally(written.map(row => groupOf(byKey.get(row.url_key)!, by)));
      for (const [name, keys] of chosen) if (keys.length === 0) selected[name] = 0;
      const sorted = (entries: [string, number][]) => Object.fromEntries(
        entries.sort((a, b) => compareCodePoints(a[0], b[0])),
      );
      return {
        selection_totals: {
          extraction_sha256: sourceDigest,
          group_by: by,
          groups: usable.size,
          requested,
          selected: written.length,
          shortfall: Math.max(requested - written.length, 0),
          available_by_group: sorted([...usable].map(([name, pool]) => [name, pool.length])),
          selected_by_group: sorted(Object.entries(selected)),
          extra_by_group: sorted([...chosen].filter(([, keys]) => keys.length > target)
            .map(([name, keys]) => [name, keys.length - target])),
          shortfall_by_group: sorted([...chosen].filter(([, keys]) => keys.length < target)
            .map(([name, keys]) => [name, target - keys.length])),
        },
      };
    },
  });
  const totals = meta.selection_totals!;
  return report([
    field("selection", pathUnder(input.root, targetPath)),
    field("grouped by", by),
    field("groups", totals.groups),
    field("requested", totals.requested),
    field("selected", totals.selected),
    field("unfilled places", totals.shortfall),
    field("groups above the target", Object.keys(totals.extra_by_group).length),
    field("groups below the target", Object.keys(totals.shortfall_by_group).length),
  ]);
}
