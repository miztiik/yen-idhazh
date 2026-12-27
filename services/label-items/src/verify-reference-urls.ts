/** Does a finished extraction still join to its manifest, its saved results and its own metadata? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ReferenceMetadataSchema } from "./declare-reference-rows";
import type { ReferenceExtractionRow } from "./declare-reference-rows";
import { extractionDir, readCheckpoints } from "./export-reference-urls";
import { field, report } from "./format-report";
import type { Report } from "./format-report";
import {
  ARTICLES_FILE, MANIFEST_FILE, METADATA_FILE, readExtractionRows, readJson, readManifest, readTextIfPresent,
} from "./read-reference-files";
import { splitWords } from "./split-article-text";
import { pathUnder, sha256Hex, shownPath } from "./write-reference-files";

export async function extractionFaults(root: string, datasetDir: string, runId: string): Promise<string[]> {
  const run = extractionDir(datasetDir, runId);
  const articles = join(run, ARTICLES_FILE);
  if (await readTextIfPresent(articles) === null) return [`no extraction at ${shownPath(root, articles)}`];
  const rows = await readExtractionRows(articles);
  const meta = ReferenceMetadataSchema.parse(await readJson(join(run, METADATA_FILE)));
  const manifest = await readManifest(datasetDir);
  const faults: string[] = [];
  if (meta.input_sha256 !== sha256Hex(await readFile(join(datasetDir, MANIFEST_FILE)))) {
    faults.push("the metadata names a manifest that is not the one on disk");
  }
  if (meta.output_sha256 !== sha256Hex(await readFile(articles))) {
    faults.push("the metadata names an extraction that is not the one on disk");
  }
  if (meta.rows !== rows.length) faults.push(`metadata says ${meta.rows} rows, the file holds ${rows.length}`);
  const sorted = (lines: number[]) => lines.sort((a, b) => a - b).join(",");
  if (sorted(rows.map(row => row.source_line)) !== sorted(manifest.map(row => row.source_line))) {
    faults.push("the exported rows do not cover the manifest's input lines exactly once");
  }
  for (const row of rows) faults.push(...rowFaults(row));
  const totals = meta.extraction_totals;
  if (totals === null) return [...faults, "an extraction metadata file carries no extraction totals"];
  const kept = rows.filter(row => row.status === "ok");
  if (totals.rows_succeeded !== kept.length) {
    faults.push(`metadata says ${totals.rows_succeeded} kept rows, the file holds ${kept.length}`);
  }
  if (totals.succeeded !== new Set(kept.map(row => row.url_key)).size) {
    faults.push("the kept-identity count does not match the file");
  }
  if (totals.pending) faults.push(`${totals.pending} identity(ies) were still pending when this was written`);
  const saved = await readCheckpoints(datasetDir, runId, rows);
  for (const row of rows) {
    const held = saved.get(row.url_key);
    if (held === undefined) faults.push(`line ${row.source_line} has no saved result behind it`);
    else if (held.status !== row.status || held.article_sha256 !== row.article_sha256) {
      faults.push(`line ${row.source_line} disagrees with the result it was built from`);
    }
  }
  return faults;
}

function rowFaults(row: ReferenceExtractionRow): string[] {
  const at = `line ${row.source_line}`;
  if (row.status !== "ok") return row.text === null ? [] : [`${at} is a failure carrying text`];
  if (row.text === null || row.article_sha256 === null || row.article_words === null) return [`${at} is a success with no text`];
  const faults: string[] = [];
  if (row.article_sha256 !== sha256Hex(row.text)) faults.push(`${at} carries a digest its text does not match`);
  if (row.article_words !== splitWords(row.text).length) faults.push(`${at} carries a word count its text does not match`);
  return faults;
}

export async function verifyReferenceUrls(input: { root: string; datasetDir: string; runId: string }): Promise<Report> {
  const faults = await extractionFaults(input.root, input.datasetDir, input.runId);
  if (faults.length > 0) return report([`${faults.length} fault(s):`, ...faults.slice(0, 20).map(fault => `  ${fault}`)], 1);
  const run = extractionDir(input.datasetDir, input.runId);
  const rows = await readExtractionRows(join(run, ARTICLES_FILE));
  const kept = rows.flatMap(row => row.status === "ok" && row.text !== null ? [{ ...row, text: row.text }] : []);
  const words = kept.map(row => splitWords(row.text).length).sort((a, b) => a - b);
  const sized = words.length === 0 ? [] : [
    field("median words", words[Math.floor(words.length / 2)]!),
    field("shortest / longest words", `${words[0]} / ${words.at(-1)}`),
    field("article bytes", kept.reduce((total, row) => total + Buffer.byteLength(row.text), 0).toLocaleString("en-US")),
  ];
  return report([
    field("extraction", pathUnder(input.root, run)),
    field("rows", rows.length),
    field("with article text", kept.length),
    field("publishers with an article", new Set(kept.map(row => row.publisher)).size),
    field("rows with no vertical", rows.filter(row => row.vertical === null).length),
    ...sized,
    field("faults", 0),
  ]);
}
