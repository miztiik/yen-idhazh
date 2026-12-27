import { afterAll, expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ReferenceDatasetRowSchema, ReferenceExtractionRowSchema, ReferenceLocalConfigSchema, ReferenceManifestRowSchema,
  ReferenceMetadataSchema, ReferenceSelectionRowSchema,
} from "../src/declare-reference-rows";
import { declareReferenceCommand } from "../src/declare-reference-command";
import { flagsOf, nearDuplicates, sketchText } from "../src/flag-article-text";
import { applyLabels, retireRows } from "../src/label-reference-rows";
import { archiveCandidates, readCandidates } from "../src/plan-reference-set";
import { readDataset, readSplit } from "../src/read-reference-files";
import {
  assignDomains, buildRows, floorFaults, leakageFaults, splitReferenceSet, textFaults, verifyReferenceSet,
} from "../src/split-reference-set";
import { RelPathSchema } from "@idhazh/common-contracts";

const CHECKOUT = fileURLToPath(new URL("../../..", import.meta.url));
const FIXTURES = join(CHECKOUT, "tests", "fixtures", "reference-dataset");
await mkdir(join(CHECKOUT, "backend", "var"), { recursive: true });
const SCRATCH = await mkdtemp(join(CHECKOUT, "backend", "var", "reference-set-test-"));
afterAll(() => rm(SCRATCH, { recursive: true, force: true }));

const json = async (path: string) => JSON.parse(await readFile(path, "utf8"));
const floors = (rows_per_split_min = 2, domains_per_split_min = 1) => ({
  rows_per_split_min, domains_per_split_min, rows_per_domain_max: 7, article_words_min: 10, request_delay_seconds: 1,
});

/** The six fixture articles and their candidate list, in a set of their own. */
async function prepared(name: string): Promise<{ root: string; datasetDir: string; workDir: string }> {
  const root = join(SCRATCH, name);
  const datasetDir = join(root, "corpus", "reference-dataset-1");
  const workDir = join(root, "work");
  await mkdir(join(datasetDir, "articles"), { recursive: true });
  await mkdir(workDir, { recursive: true });
  await copyFile(join(FIXTURES, "candidates-six.jsonl"), join(workDir, "candidates.jsonl"));
  for (const candidate of await readCandidates(workDir)) {
    const file = `${candidate.url_key}.txt`;
    await copyFile(join(FIXTURES, "articles", file), join(datasetDir, "articles", file));
  }
  return { root, datasetDir, workDir };
}

test("each outlet lands on one side, and a floor catches what disjointness cannot", async () => {
  const { datasetDir, workDir } = await prepared("split-rules");
  const rows = await buildRows(await readCandidates(workDir), datasetDir, "2026-09-13", "reader");
  const counts = new Map(Array.from({ length: 10 }, (_, n) => [`outlet-${n}.example`, (n * 7) % 23 + 1]));
  expect(new Set(assignDomains(counts).values())).toEqual(new Set(["dev", "test"]));
  const keys = rows.map(row => row.url_key);
  expect(leakageFaults(rows, { dev: keys, test: [] })).toEqual([]);
  expect(floorFaults(rows, { dev: keys, test: [] }, floors())).toContain("test holds 0 rows, under the floor of 2");
  const leaking = join(FIXTURES, "leaking");
  const leaked = await readDataset(leaking);
  const faults = leakageFaults(leaked, { dev: await readSplit(leaking, "dev"), test: await readSplit(leaking, "test") });
  expect(faults.some(fault => fault.startsWith("1 url_key on both sides"))).toBe(true);
  expect(faults.some(fault => fault.startsWith("1 domain on both sides"))).toBe(true);
});

test("split writes nothing that fails a check, and verify notices an edited article", async () => {
  const { root, datasetDir, workDir } = await prepared("split");
  const run = { root, datasetDir, workDir, fetchedOn: "2026-09-13", extractor: "reader" };
  expect((await splitReferenceSet({ ...run, knobs: floors(5) })).exit_code).toBe(1);
  expect(await readDataset(datasetDir)).toEqual([]);
  expect((await splitReferenceSet({ ...run, knobs: floors() })).exit_code).toBe(0);
  const rows = await readDataset(datasetDir);
  expect(rows).toHaveLength(6);
  expect((await verifyReferenceSet({ root, datasetDir, knobs: floors() })).exit_code).toBe(0);
  await writeFile(join(datasetDir, "articles", `${rows[0]!.url_key}.txt`), "a different article\n");
  expect(await textFaults(rows.slice(0, 1), datasetDir))
    .toEqual([`${rows[0]!.url_key.slice(0, 12)} article text no longer matches its digest`]);
});

test("labels are checked against the taxonomy before a byte is written, and retiring keeps the floors", async () => {
  const { root, datasetDir, workDir } = await prepared("labels");
  await splitReferenceSet({ root, datasetDir, workDir, fetchedOn: "2026-09-13", extractor: "reader", knobs: floors() });
  await mkdir(join(root, "config"), { recursive: true });
  await copyFile(join(CHECKOUT, "config", "taxonomy.json"), join(root, "config", "taxonomy.json"));
  await writeFile(join(root, "config", "idhazh.json"), JSON.stringify({ reference_dataset: floors(2, 1) }));
  const taxonomy = await json(join(CHECKOUT, "config", "taxonomy.json"));
  const labels = {
    desk: taxonomy.sections[0].id, article_kind: "report", sentiment: "positive",
    stances: Object.fromEntries(taxonomy.stance_axes.map((axis: any) => [axis.id, "not-applicable"])),
    reference_summary: Array(30).fill("word").join(" "), labelled_by: "human", definition_version: taxonomy.version,
  };
  const [first] = await readDataset(datasetDir);
  const source = join(root, "labels.jsonl");
  const apply = async (entry: unknown) => {
    await writeFile(source, `${JSON.stringify(entry)}\n`);
    return applyLabels(root, source);
  };
  const before = await readFile(join(datasetDir, "dataset.jsonl"), "utf8");
  await expect(apply({ url_key: first!.url_key, labels: { ...labels, desk: "nowhere" } })).rejects.toThrow("is not an active vertical");
  await expect(apply({ url_key: first!.url_key, labels, second_labels: labels })).rejects.toThrow("tests nothing");
  expect(await readFile(join(datasetDir, "dataset.jsonl"), "utf8")).toBe(before);
  await apply({ url_key: first!.url_key, labels });
  expect((await readDataset(datasetDir)).find(row => row.url_key === first!.url_key)!.labels.desk).toBe(labels.desk);

  const verdicts = join(root, "verdicts.tsv");
  const big = (await readDataset(datasetDir)).filter(row => row.source_domain === "example.com");
  const drop = big.slice(0, 3).map(row => `${row.url_key}\ttruncated\tstops early`).join("\n");
  await writeFile(verdicts, drop);
  await expect(retireRows(root, verdicts, "2026-09-20")).rejects.toThrow("under its floor");
  await writeFile(verdicts, drop.split("\n")[0]!);
  expect((await retireRows(root, verdicts, "2026-09-20")).lines).toEqual(["removed 1 rows, cleared 0"]);
  expect((await readDataset(datasetDir)).length).toBe(5);
  expect(await readFile(join(datasetDir, "removed.tsv"), "utf8")).toContain("\ttruncated\t2026-09-20\t");
});

test("plan reads the named days only", async () => {
  const digest = join(SCRATCH, "digest");
  for (const [day, body] of [["2026-09-01", JSON.stringify({
    date: "2026-09-01", items: [{ source_url: "https://example.org/bridge?utm_source=a", title: "A bridge opened" }],
  })], ["2026-09-02", "not json"]] as const) {
    await mkdir(join(digest, ...day.split("-")), { recursive: true });
    await writeFile(join(digest, ...day.split("-"), "digest.json"), body);
  }
  const [candidate] = await archiveCandidates(digest, ["2026-09-01"]);
  expect([candidate!.canonical_url, candidate!.domain, candidate!.source_id])
    .toEqual(["https://example.org/bridge", "example.org", "unknown"]);
});

test("the API's command keeps paths under the checkout and days real", () => {
  const command = declareReferenceCommand(RelPathSchema);
  expect(command.safeParse({ verb: "verify", dataset_dir: "../elsewhere" }).success).toBe(false);
  expect(command.safeParse({ verb: "plan", days: ["2026-02-30"] }).success).toBe(false);
  expect(command.safeParse({ verb: "export-urls", run_id: "../run" }).success).toBe(false);
});

test("the text checks flag what is not an article, and near copies", () => {
  const limits = {
    words_min: 120, short_line_words: 5, link_dump_ratio: 0.6, promo_hits: 2, sentence_words_min: 8,
    fragment_ratio_min: 0.35, near_duplicate_jaccard: 0.7,
  };
  expect(flagsOf("Home\nWorld\nSport\nTech\nMore", limits)).toEqual(["fragmented", "no_sentence", "short"]);
  expect(flagsOf("Watch the video to see it. Subscribe now, then upgrade to paid for more of this story.", limits))
    .toEqual(["promotional", "short", "video_or_podcast"]);
  const words = Array.from({ length: 150 }, (_, n) => `word${String.fromCharCode(97 + n % 26)}${n}x`).join(" ");
  const sketches = new Map([["a", sketchText(words)], ["b", sketchText(`${words} extra`)], ["c", sketchText("one two three four five six")]]);
  expect(nearDuplicates(sketches, 0.7)).toEqual(new Set(["a", "b"]));
});

test("the TypeScript shapes accept the committed contract fixtures unchanged", async () => {
  const fixtures = join(CHECKOUT, "tests", "fixtures", "contracts");
  for (const [schema, names] of [
    [ReferenceLocalConfigSchema, ["reference-dataset-config/defaults"]],
    [ReferenceManifestRowSchema, ["reference-dataset-manifest/newsletter-on-a-shared-platform"]],
    [ReferenceExtractionRowSchema, ["reference-dataset-extractions/extracted", "reference-dataset-extractions/robots-denied"]],
    [ReferenceSelectionRowSchema, ["reference-dataset-selection/chosen"]],
    [ReferenceDatasetRowSchema, ["reference-dataset-row/unlabelled", "reference-dataset-row/labelled-by-two-people"]],
    [ReferenceMetadataSchema, ["reference-dataset-metadata/import", "reference-dataset-metadata/extraction", "reference-dataset-metadata/selection"]],
  ] as const) {
    for (const name of names) {
      const fixture = await json(join(fixtures, `${name}.json`));
      expect(schema.parse(fixture) as unknown).toEqual(fixture);
    }
  }
  const row = await json(join(fixtures, "reference-dataset-row", "unlabelled.json"));
  expect(() => ReferenceDatasetRowSchema.parse({ ...row, canonical_url: "https://elsewhere.example/a" })).toThrow();
  const failed = await json(join(fixtures, "reference-dataset-extractions", "robots-denied.json"));
  expect(() => ReferenceExtractionRowSchema.parse({ ...failed, text: "partial" })).toThrow();
  const imports = await json(join(fixtures, "reference-dataset-metadata", "import.json"));
  expect(() => ReferenceMetadataSchema.parse({ ...imports, import_totals: null })).toThrow();
});
