/** Which collection file do the saved results of one extraction run become? */
import { join } from "node:path";
import { deriveSanitizerIdentity } from "../../../packages/common-contracts/src/source-text/derive-sanitizer-identity";
import { ReferenceExtractionRowSchema } from "./declare-reference-rows";
import type { ReferenceExtractionRow, ReferenceLocalConfig } from "./declare-reference-rows";
import { field, FIELD_WIDTH, report } from "./format-report";
import type { Report } from "./format-report";
import {
  ARTICLES_FILE, MANIFEST_FILE, METADATA_FILE, readJson, readManifest, readTextIfPresent,
} from "./read-reference-files";
import { tally, utcNow, writeReferenceCollection } from "./write-reference-collection";
import { pathUnder } from "./write-reference-files";

export const runDir = (datasetDir: string, runId: string) => join(datasetDir, "scratch", runId);
export const extractionDir = (datasetDir: string, runId: string) => join(datasetDir, "extractions", runId);

/** The saved result of each manifest identity, read by name; a missing one is left out. */
export async function readCheckpoints(
  datasetDir: string, runId: string, rows: readonly { url_key: string }[],
): Promise<Map<string, ReferenceExtractionRow>> {
  const found = new Map<string, ReferenceExtractionRow>();
  for (const urlKey of new Set(rows.map(row => row.url_key))) {
    const text = await readTextIfPresent(join(runDir(datasetDir, runId), "items", `${urlKey}.json`));
    if (text === null) continue;
    const record = ReferenceExtractionRowSchema.parse(JSON.parse(text));
    if (record.url_key !== urlKey) throw new Error(`the saved result named ${urlKey.slice(0, 12)} is another article's`);
    found.set(urlKey, record);
  }
  return found;
}

export async function exportReferenceUrls(input: {
  root: string; datasetDir: string; local: ReferenceLocalConfig; runId: string;
}): Promise<Report> {
  const manifest = await readManifest(input.datasetDir);
  const saved = await readCheckpoints(input.datasetDir, input.runId, manifest);
  const pending = manifest.filter(row => !saved.has(row.url_key));
  if (pending.length > 0) {
    return report([
      `${pending.length} identity(ies) have no result yet, so nothing was exported:`,
      ...pending.slice(0, 10).map(row => `  line ${row.source_line}: ${[...row.source_url].slice(0, 100).join("")}`),
    ], 1);
  }
  // Each input line keeps its own position and supplied address; aliases share one saved result.
  const rows = manifest.map(row => ReferenceExtractionRowSchema.parse(
    { ...saved.get(row.url_key)!, source_line: row.source_line, source_url: row.source_url },
  ));
  const extractors = new Set(rows.flatMap(row => row.extractor_version ? [row.extractor_version] : []));
  if (extractors.size !== 1) {
    return report([`the saved articles name ${extractors.size} extractors, not one, so nothing was exported`], 1);
  }
  const marker = await readJson(join(runDir(input.datasetDir, input.runId), "run.json")) as {
    started_at: string; manifest_sha256: string;
  };
  const target = join(extractionDir(input.datasetDir, input.runId), ARTICLES_FILE);
  const { meta } = await writeReferenceCollection({
    root: input.root, phase: "extraction", inputPath: join(input.datasetDir, MANIFEST_FILE), outputPath: target,
    metadataPath: join(extractionDir(input.datasetDir, input.runId), METADATA_FILE), rows,
    rowSchema: ReferenceExtractionRowSchema, settings: input.local,
    totals: written => {
      const identities = new Set(written.map(row => row.url_key)).size;
      const kept = written.filter(row => row.status === "ok");
      const succeeded = new Set(kept.map(row => row.url_key)).size;
      return {
        extraction_totals: {
          started_at: String(marker.started_at),
          finished_at: utcNow(),
          manifest_sha256: String(marker.manifest_sha256),
          extractor_version: [...extractors][0]!,
          sanitizer_version: deriveSanitizerIdentity(),
          unique_attempted: identities,
          succeeded,
          failed: identities - succeeded,
          pending: 0,
          rows_succeeded: kept.length,
          rows_failed: written.length - kept.length,
          failure_codes: tally(written.flatMap(row => row.failure_code ? [row.failure_code] : [])),
          succeeded_by_publisher: tally(kept.map(row => row.publisher)),
        },
      };
    },
  });
  const totals = meta.extraction_totals!;
  return report([
    field("articles", pathUnder(input.root, target)),
    field("rows", meta.rows),
    field("unique identities", totals.unique_attempted),
    field("with article text", totals.succeeded),
    field("with a typed failure", totals.failed),
    field("publishers with an article", Object.keys(totals.succeeded_by_publisher).length),
    ...Object.entries(totals.failure_codes).map(([code, count]) => `  ${code.padEnd(FIELD_WIDTH - 2)} ${count}`),
  ]);
}
