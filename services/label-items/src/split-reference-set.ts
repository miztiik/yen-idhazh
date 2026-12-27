/** Can the frozen set be split by outlet so that no number taken on it is flattered? */
import { join } from "node:path";
import { deriveSanitizerIdentity } from "../../../packages/common-contracts/src/source-text/derive-sanitizer-identity";
import { isUnlabelled, ReferenceDatasetRowSchema, SPLITS } from "./declare-reference-rows";
import type { ReferenceDatasetRow, ReferenceSplit } from "./declare-reference-rows";
import { field, quotedList, report } from "./format-report";
import type { Report } from "./format-report";
import { readCandidates } from "./plan-reference-set";
import type { Candidate } from "./plan-reference-set";
import { articlePath, DATASET_FILE, readDataset, readSplit, readTextIfPresent } from "./read-reference-files";
import type { ReferenceKnobs } from "./read-reference-files";
import { compareCodePoints, splitWords } from "./split-article-text";
import { jsonLine, sha256Hex, shownPath, writeAtomically } from "./write-reference-files";

export type Splits = Record<ReferenceSplit, string[]>;

/** Largest outlet first, each to the side that is behind; ties go by name. */
export function assignDomains(counts: ReadonlyMap<string, number>): Map<string, ReferenceSplit> {
  const sizes = { dev: 0, test: 0 };
  const assigned = new Map<string, ReferenceSplit>();
  for (const [domain, count] of [...counts].sort((a, b) => b[1] - a[1] || compareCodePoints(a[0], b[0]))) {
    const side: ReferenceSplit = sizes.dev <= sizes.test ? "dev" : "test";
    assigned.set(domain, side);
    sizes[side] += count;
  }
  return assigned;
}

export function leakageFaults(rows: readonly ReferenceDatasetRow[], splits: Splits): string[] {
  const faults: string[] = [];
  const dev = new Set(splits.dev);
  const test = new Set(splits.test);
  const byKey = new Map(rows.map(row => [row.url_key, row]));
  const both = [...dev].filter(key => test.has(key)).sort(compareCodePoints);
  if (both.length > 0) faults.push(`${both.length} url_key on both sides of the split: ${quotedList(both.slice(0, 3))}`);
  const domains = new Map<string, Set<ReferenceSplit>>();
  for (const side of SPLITS) {
    for (const key of splits[side]) {
      const row = byKey.get(key);
      if (row !== undefined) domains.set(row.source_domain, (domains.get(row.source_domain) ?? new Set()).add(side));
    }
  }
  const shared = [...domains].filter(([, sides]) => sides.size > 1).map(([name]) => name).sort(compareCodePoints);
  if (shared.length > 0) faults.push(`${shared.length} domain on both sides of the split: ${quotedList(shared.slice(0, 3))}`);
  const listed = new Set([...dev, ...test]);
  const missing = [...byKey.keys()].filter(key => !listed.has(key)).sort(compareCodePoints);
  if (missing.length > 0) faults.push(`${missing.length} dataset row is in no split: ${quotedList(missing.slice(0, 3))}`);
  const unknown = [...listed].filter(key => !byKey.has(key)).sort(compareCodePoints);
  if (unknown.length > 0) faults.push(`${unknown.length} split key has no dataset row: ${quotedList(unknown.slice(0, 3))}`);
  return faults;
}

/** A disjointness check passes on an empty set, so each side has a floor of rows and of outlets. */
export function floorFaults(rows: readonly ReferenceDatasetRow[], splits: Splits, knobs: ReferenceKnobs): string[] {
  const byKey = new Map(rows.map(row => [row.url_key, row]));
  const faults: string[] = [];
  for (const side of SPLITS) {
    const keys = splits[side].filter(key => byKey.has(key));
    const domains = new Set(keys.map(key => byKey.get(key)!.source_domain));
    if (keys.length < knobs.rows_per_split_min) {
      faults.push(`${side} holds ${keys.length} rows, under the floor of ${knobs.rows_per_split_min}`);
    }
    if (domains.size < knobs.domains_per_split_min) {
      faults.push(`${side} covers ${domains.size} registrable domains, under the floor of ${knobs.domains_per_split_min}`);
    }
  }
  return faults;
}

/** A row whose article file is gone, or is no longer the text its label was taken against. */
export async function textFaults(rows: readonly ReferenceDatasetRow[], datasetDir: string): Promise<string[]> {
  const faults: string[] = [];
  for (const row of rows) {
    const text = await readTextIfPresent(articlePath(datasetDir, row.url_key));
    const name = row.url_key.slice(0, 12);
    if (text === null) faults.push(`${name} has no article file`);
    else if (sha256Hex(text) !== row.article_sha256) faults.push(`${name} article text no longer matches its digest`);
    else if (splitWords(text).length !== row.article_words) faults.push(`${name} article word count no longer matches the row`);
  }
  return faults;
}

/** One row per candidate whose article text is on disk, in url_key order. */
export async function buildRows(
  candidates: readonly Candidate[], datasetDir: string, fetchedOn: string, extractorVersion: string,
): Promise<ReferenceDatasetRow[]> {
  const rows: ReferenceDatasetRow[] = [];
  const sanitizer = deriveSanitizerIdentity();
  for (const candidate of [...candidates].sort((a, b) => compareCodePoints(a.url_key, b.url_key))) {
    const text = await readTextIfPresent(articlePath(datasetDir, candidate.url_key));
    if (text === null) continue;
    const { domain, ...identity } = candidate;
    rows.push(ReferenceDatasetRowSchema.parse({
      ...identity, source_domain: domain, article_words: splitWords(text).length, article_sha256: sha256Hex(text),
      extractor_version: extractorVersion, sanitizer_version: sanitizer, fetched_on: fetchedOn,
    }));
  }
  return rows;
}

function summaryLines(rows: readonly ReferenceDatasetRow[], splits: Splits): string[] {
  const byKey = new Map(rows.map(row => [row.url_key, row]));
  return [
    field("rows", rows.length),
    field("registrable domains", new Set(rows.map(row => row.source_domain)).size),
    ...SPLITS.map(side => {
      const held = splits[side].flatMap(key => byKey.get(key) ?? []);
      const words = held.map(row => row.article_words).sort((a, b) => a - b);
      const median = words[Math.floor(words.length / 2)] ?? 0;
      return field(`  ${side}`, `${held.length} rows, ${new Set(held.map(row => row.source_domain)).size} domains, median ${median} words`);
    }),
    field("rows a person has labelled", rows.filter(row => !isUnlabelled(row.labels)).length),
  ];
}

export async function splitReferenceSet(input: {
  root: string; datasetDir: string; workDir: string; knobs: ReferenceKnobs; fetchedOn: string | null; extractor: string;
}): Promise<Report> {
  const candidates = await readCandidates(input.workDir);
  if (candidates.length === 0) return report([`no candidates under ${shownPath(input.root, input.workDir)}. Run \`plan\` first`], 1);
  const day = input.fetchedOn ?? new Date().toISOString().slice(0, 10);
  const rows = await buildRows(candidates, input.datasetDir, day, input.extractor);
  if (rows.length === 0) {
    return report([`no candidate has article text under ${shownPath(input.root, join(input.datasetDir, "articles"))}`], 1);
  }
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.source_domain, (counts.get(row.source_domain) ?? 0) + 1);
  const sides = assignDomains(counts);
  const splits: Splits = { dev: [], test: [] };
  for (const row of rows) splits[sides.get(row.source_domain)!].push(row.url_key);
  for (const side of SPLITS) splits[side].sort(compareCodePoints);
  const faults = [...leakageFaults(rows, splits), ...floorFaults(rows, splits, input.knobs)];
  const lines = summaryLines(rows, splits);
  if (faults.length > 0) {
    return report([...lines, ...faults.map(fault => `  REFUSED ${fault}`), "refusing to write a set that fails a check above"], 1);
  }
  const dataset = join(input.datasetDir, DATASET_FILE);
  await writeAtomically(dataset, rows.map(row => `${jsonLine(row)}\n`).join(""));
  for (const side of SPLITS) {
    await writeAtomically(join(input.datasetDir, "splits", `${side}.txt`), splits[side].map(key => `${key}\n`).join(""));
  }
  return report([...lines, `wrote ${shownPath(input.root, dataset)} and both split lists`]);
}

/** Every check over what is committed; the set is frozen, so the read is bounded. */
export async function verifyReferenceSet(input: {
  root: string; datasetDir: string; knobs: ReferenceKnobs;
}): Promise<Report> {
  const rows = await readDataset(input.datasetDir);
  if (rows.length === 0) return report([`no dataset under ${shownPath(input.root, input.datasetDir)}`], 1);
  const splits: Splits = {
    dev: await readSplit(input.datasetDir, "dev"), test: await readSplit(input.datasetDir, "test"),
  };
  const faults = [
    ...leakageFaults(rows, splits), ...floorFaults(rows, splits, input.knobs), ...await textFaults(rows, input.datasetDir),
  ];
  return report([
    ...summaryLines(rows, splits),
    ...faults.map(fault => `  FAULT ${fault}`),
    faults.length === 0 ? "every check passed" : `${faults.length} checks failed`,
  ], faults.length === 0 ? 0 : 1);
}
