/** How does a person's labelling pass change the frozen set, and only with words the taxonomy names? */
import { appendFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { TaxonomyConfigSchema } from "../../../tools/text-analysis-caller/src/contracts/taxonomy-tasks.schema";
import { isUnlabelled, ReferenceLabelsSchema, SPLITS } from "./declare-reference-rows";
import type { ReferenceDatasetRow, ReferenceLabels, ReferenceSplit } from "./declare-reference-rows";
import { quotedList, RefusedError, report } from "./format-report";
import type { Report } from "./format-report";
import { articlePath, DATASET_FILE, readDataset, readJson, readReferenceKnobs, readTextFile, readTextIfPresent } from "./read-reference-files";
import { codePointLength, splitLines, splitWords, trimText } from "./split-article-text";
import { jsonLine, writeAtomically } from "./write-reference-files";

const DATASET_DIR = "corpus/reference-dataset-1";
const TAXONOMY_FILE = "config/taxonomy.json";
const REMOVED_FILE = "removed.tsv";
// Four defects no shape check sees; `keep` records a row that was checked and cleared.
const RETIRE_REASONS = ["no-article", "title-mismatch", "many-articles", "truncated"];
const SUMMARY_WORDS_MIN = 25;

const EntrySchema = z.object({ url_key: z.string().default(""), labels: z.unknown(), second_labels: z.unknown().optional() });

export async function readSplits(datasetDir: string): Promise<Map<string, ReferenceSplit>> {
  const where = new Map<string, ReferenceSplit>();
  for (const side of SPLITS) {
    for (const key of splitWords(await readTextFile(join(datasetDir, "splits", `${side}.txt`)))) where.set(key, side);
  }
  return where;
}

/** Desks and lenses may be drafts, so a pass can annotate against a term before it is published. */
async function readVocabulary(root: string) {
  const taxonomy = TaxonomyConfigSchema.parse(await readJson(join(root, TAXONOMY_FILE)));
  const usable = (entries: readonly { id: string; status: string }[]) =>
    new Set(entries.filter(entry => entry.status !== "retired").map(entry => entry.id));
  const kinds = taxonomy.article_kinds.filter(entry => entry.status === "active");
  return {
    version: taxonomy.version,
    desks: usable(taxonomy.sections ?? taxonomy.verticals ?? []),
    lenses: usable(taxonomy.tags ?? taxonomy.lenses ?? []),
    kinds: kinds.map(entry => entry.id),
    gated: new Set(kinds.filter(entry => entry.opens_stance_gate).map(entry => entry.id)),
    sentiments: taxonomy.sentiments.filter(entry => entry.status === "active").map(entry => entry.id),
    stances: new Map(taxonomy.stance_axes.filter(axis => axis.status === "active")
      .map(axis => [axis.id, { decline: axis.decline_id, poles: axis.poles.map(pole => pole.id) }])),
  };
}
type Vocabulary = Awaited<ReturnType<typeof readVocabulary>>;

export function checkLabels(labels: ReferenceLabels, vocabulary: Vocabulary, where: string): void {
  const refuse = (what: string): never => {
    throw new RefusedError(`${where}: ${what}`);
  };
  const { desks, lenses, kinds, gated, sentiments, stances } = vocabulary;
  if (labels.desk === null || !desks.has(labels.desk)) refuse(`desk '${labels.desk}' is not an active vertical`);
  const unknown = labels.lenses.filter(lens => !lenses.has(lens));
  if (unknown.length > 0) refuse(`lenses ${quotedList(unknown)} are not active`);
  if (new Set(labels.lenses).size !== labels.lenses.length) refuse("a lens is listed twice");
  if (labels.article_kind === null || !kinds.includes(labels.article_kind)) {
    refuse(`article_kind '${labels.article_kind}' is not one of ${quotedList(kinds)}`);
  }
  const axes = Object.keys(labels.stances);
  if (axes.length !== stances.size || !axes.every(axis => stances.has(axis))) {
    refuse(`stances must carry exactly ${quotedList([...stances.keys()].sort())}`);
  }
  for (const [axis, value] of Object.entries(labels.stances)) {
    const { decline, poles } = stances.get(axis)!;
    if (value !== decline && !poles.includes(value)) refuse(`${axis} may not be '${value}'`);
  }
  if (!gated.has(labels.article_kind!)) {
    const live = Object.entries(labels.stances).filter(([axis, value]) => value !== stances.get(axis)!.decline)
      .map(([axis]) => axis);
    if (live.length > 0) refuse(`the gate is shut on a ${labels.article_kind}, so ${quotedList(live)} may not carry a stance`);
  }
  if (labels.sentiment !== null && !sentiments.includes(labels.sentiment)) {
    refuse(`sentiment '${labels.sentiment}' is not one of ${quotedList(sentiments)}`);
  }
  if (labels.labelled_by !== "human") refuse(`labelled_by is '${labels.labelled_by}', and a label is a person's`);
  if (labels.definition_version !== vocabulary.version) {
    refuse(`definition_version '${labels.definition_version}' is not the committed '${vocabulary.version}'`);
  }
}

function summaryFault(labels: ReferenceLabels): string | null {
  const text = labels.reference_summary;
  if (text === null) return "reference_summary is empty";
  if (codePointLength(text) !== Buffer.byteLength(text)) return "reference_summary is not ASCII";
  if (splitWords(text).length < SUMMARY_WORDS_MIN) return `reference_summary is under ${SUMMARY_WORDS_MIN} words`;
  return null;
}

function parseLabels(value: unknown, name: string): ReferenceLabels {
  const parsed = ReferenceLabelsSchema.safeParse(value);
  if (!parsed.success) throw new RefusedError(`${name}: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

async function writeRows(datasetDir: string, rows: readonly ReferenceDatasetRow[]): Promise<void> {
  await writeAtomically(join(datasetDir, DATASET_FILE), rows.map(row => `${jsonLine(row)}\n`).join(""));
}

/** Every value is checked before a byte is written. `second_labels` is a second reading, not a correction. */
export async function applyLabels(root: string, source: string): Promise<Report> {
  const datasetDir = join(root, DATASET_DIR);
  const rows = await readDataset(datasetDir);
  const positions = new Map(rows.map((row, index) => [row.url_key, index]));
  const vocabulary = await readVocabulary(root);
  const entries = splitLines(await readTextFile(source)).filter(line => trimText(line) !== "")
    .map(line => EntrySchema.parse(JSON.parse(line)));
  let touched = 0;
  for (const entry of entries) {
    const key = entry.url_key.slice(0, 12);
    const index = positions.get(entry.url_key);
    if (index === undefined) throw new RefusedError(`${key || "<missing>"}: no such row`);
    const first = parseLabels(entry.labels, key);
    const second = entry.second_labels ? parseLabels(entry.second_labels, key) : null;
    checkLabels(first, vocabulary, `${key} labels`);
    const fault = summaryFault(first);
    if (fault !== null) throw new RefusedError(`${key} labels: ${fault}`);
    if (second !== null) {
      checkLabels(second, vocabulary, `${key} second`);
      if (Bun.deepEquals(first, second)) throw new RefusedError(`${key}: second_labels repeats labels, so it tests nothing`);
    }
    rows[index] = { ...rows[index]!, labels: first, second_labels: second };
    touched += 1;
  }
  await writeRows(datasetDir, rows);
  return report([`wrote ${touched} rows`]);
}

export async function planLabels(root: string, offset: number, size: number, side: ReferenceSplit | null): Promise<Report> {
  const datasetDir = join(root, DATASET_DIR);
  const where = await readSplits(datasetDir);
  const rows = (await readDataset(datasetDir))
    .filter(row => isUnlabelled(row.labels) && (side === null || where.get(row.url_key) === side));
  return report(rows.slice(offset, offset + size).map(row =>
    [row.url_key, where.get(row.url_key) ?? "dev", row.article_words, row.source_domain, row.title].join("\t")));
}

/** Drops rows a second reader found unusable against the text, never below either side's floors. */
export async function retireRows(root: string, source: string, on: string): Promise<Report> {
  const datasetDir = join(root, DATASET_DIR);
  const rows = await readDataset(datasetDir);
  const where = await readSplits(datasetDir);
  const byKey = new Map(rows.map(row => [row.url_key, row]));
  const floors = await readReferenceKnobs(join(root, "config"));
  const going = new Map<string, [string, string]>();
  let cleared = 0;
  splitLines(await readTextFile(source)).forEach((line, index) => {
    if (trimText(line) === "") return;
    const parts = line.split("\t");
    if (parts.length !== 3) throw new RefusedError(`line ${index + 1}: expected key, verdict and evidence`);
    const [key, verdict, evidence] = parts.map(trimText) as [string, string, string];
    if (verdict === "keep") {
      cleared += 1;
      return;
    }
    if (!RETIRE_REASONS.includes(verdict)) {
      throw new RefusedError(`line ${index + 1}: '${verdict}' is not one of ${quotedList(RETIRE_REASONS)}`);
    }
    if (!byKey.has(key)) throw new RefusedError(`line ${index + 1}: ${key.slice(0, 12)} is not in the set`);
    if (evidence === "") throw new RefusedError(`line ${index + 1}: ${key.slice(0, 12)} has no evidence, so it is an opinion`);
    going.set(key, [verdict, evidence]);
  });

  const kept = rows.filter(row => !going.has(row.url_key));
  for (const side of SPLITS) {
    const held = kept.filter(row => where.get(row.url_key) === side);
    if (held.length < floors.rows_per_split_min) {
      throw new RefusedError(`${side} would fall to ${held.length} rows, under its floor`);
    }
    const domains = new Set(held.map(row => row.source_domain)).size;
    if (domains < floors.domains_per_split_min) {
      throw new RefusedError(`${side} would fall to ${domains} domains, under its floor`);
    }
  }
  await writeRows(datasetDir, kept);
  for (const side of SPLITS) {
    const keys = kept.filter(row => where.get(row.url_key) === side).map(row => `${row.url_key}\n`);
    await writeAtomically(join(datasetDir, "splits", `${side}.txt`), keys.join(""));
  }
  const record = join(datasetDir, REMOVED_FILE);
  let body = await readTextIfPresent(record) === null ? "url_key\treason\tremoved_on\tsplit\tsource_domain\tevidence\n" : "";
  for (const [key, [verdict, evidence]] of going) {
    await rm(articlePath(datasetDir, key), { force: true });
    body += [key, verdict, on, where.get(key) ?? "dev", byKey.get(key)!.source_domain, evidence].join("\t") + "\n";
  }
  await appendFile(record, body);
  return report([`removed ${going.size} rows, cleared ${cleared}`]);
}

export async function labelStatus(root: string): Promise<Report> {
  const datasetDir = join(root, DATASET_DIR);
  const where = await readSplits(datasetDir);
  const rows = await readDataset(datasetDir);
  return report([
    `rows            ${rows.length}`,
    `labelled        ${rows.filter(row => !isUnlabelled(row.labels)).length}`,
    `second reading  ${rows.filter(row => row.second_labels !== null).length}`,
    ...SPLITS.map(side => {
      const held = rows.filter(row => where.get(row.url_key) === side);
      return `  ${side.padEnd(12)} ${held.filter(row => !isUnlabelled(row.labels)).length} of ${held.length}`;
    }),
  ]);
}
