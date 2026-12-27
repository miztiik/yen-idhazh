import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { cleanReferenceUrls } from "../src/clean-reference-urls";
import { ReferenceLocalConfigSchema } from "../src/declare-reference-rows";
import type { ReferenceLocalConfig } from "../src/declare-reference-rows";
import { exportReferenceUrls } from "../src/export-reference-urls";
import { importReferenceUrls } from "../src/import-reference-urls";
import { allocate, selectReferenceUrls } from "../src/select-reference-urls";
import { extractionFaults } from "../src/verify-reference-urls";

const CHECKOUT = fileURLToPath(new URL("../../..", import.meta.url));
const FIXTURES = join(CHECKOUT, "tests", "fixtures", "reference-dataset");
await mkdir(join(CHECKOUT, "backend", "var"), { recursive: true });
const SCRATCH = await mkdtemp(join(CHECKOUT, "backend", "var", "reference-urls-test-"));
afterAll(() => rm(SCRATCH, { recursive: true, force: true }));

const sha = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");
const json = async (path: string) => JSON.parse(await readFile(path, "utf8"));
const DEFAULTS = await json(join(CHECKOUT, "tests", "fixtures", "contracts", "reference-dataset-config", "defaults.json"));
const localConfig = (changes: Record<string, unknown> = {}): ReferenceLocalConfig =>
  ReferenceLocalConfigSchema.parse({ ...DEFAULTS, input_file: "set/urls.txt", ...changes });

/** The fixture list imported into a collection of its own. */
async function imported(name: string, extra = ""): Promise<{ root: string; datasetDir: string; exit: number }> {
  const root = join(SCRATCH, name);
  const datasetDir = join(root, "set");
  await mkdir(datasetDir, { recursive: true });
  await writeFile(join(datasetDir, "urls.txt"), await readFile(join(FIXTURES, "url-inputs.txt"), "utf8") + extra);
  const answer = await importReferenceUrls({
    root, datasetDir, local: localConfig(), sourcesPath: join(FIXTURES, "url-source-config.json"),
  });
  return { root, datasetDir, exit: answer.exit_code };
}

/** One saved result per identity, as an extraction pass leaves them; `saved` stops early. */
async function savedRun(datasetDir: string, saved = Number.POSITIVE_INFINITY): Promise<void> {
  const items = join(datasetDir, "scratch", "run", "items");
  await mkdir(items, { recursive: true });
  const manifest = await json(join(datasetDir, "manifest.json"));
  const identities = new Map<string, any>(manifest.map((row: any) => [row.url_key, row]));
  const text = "One paragraph.\n\nAnd a second one, so the break survives.";
  for (const [urlKey, row] of [...identities].sort().slice(0, saved)) {
    const { source_id: _feed, version: _version, ...identity } = row;
    await writeFile(join(items, `${urlKey}.json`), JSON.stringify({
      ...identity, status: "ok", text, article_words: text.split(/\s+/).length, article_sha256: sha(text),
      fetched_at: "2026-09-13T09:14:02Z", extracted_at: "2026-09-13T09:14:03Z",
      extractor_version: "trafilatura-2.0.0-idhazh-2", sanitizer_version: "idhazh-sanitize-3",
    }));
  }
  await writeFile(join(datasetDir, "scratch", "run", "run.json"), JSON.stringify({
    manifest_sha256: sha(await readFile(join(datasetDir, "manifest.json"))), started_at: "2026-09-13T09:14:00Z",
  }));
}

test("the manifest keeps every line, shares one identity between equal addresses and names feeds", async () => {
  const { datasetDir } = await imported("manifest");
  const rows = await json(join(datasetDir, "manifest.json"));
  const meta = await json(join(datasetDir, "manifest.meta.json"));
  expect(rows.map((row: any) => row.source_line)).toEqual([1, 2, 3, 4, 5, 7, 8]);
  const briefing = rows.filter((row: any) => row.publisher === "chipbriefing");
  expect(new Set(briefing.map((row: any) => row.url_key)).size).toBe(1);
  expect(meta.import_totals.equivalent_urls).toBe(1);
  expect(rows.find((row: any) => row.host === "globaltimes.cn").source_id).toBeNull();
  expect(rows.find((row: any) => row.host === "bbc.co.uk").source_id).toBe("bbc-world");
  expect(meta.lengthened_publishers).toEqual({ "bbc-co-uk": "public_suffix", "news-bbc-co-uk": "host" });
  expect(meta.output_sha256).toBe(sha(await readFile(join(datasetDir, "manifest.json"))));
  const blocked = await imported("blocked", "not-an-address\n");
  expect(blocked.exit).toBe(1);
  expect(await Bun.file(join(blocked.datasetDir, "manifest.json")).exists()).toBe(false);
});

test("an export waits for every identity, writes one row per line, and verifies until a text changes", async () => {
  const { root, datasetDir } = await imported("export");
  await savedRun(datasetDir, 2);
  const run = { root, datasetDir, local: localConfig(), runId: "run" };
  expect((await exportReferenceUrls(run)).exit_code).toBe(1);
  await savedRun(datasetDir);
  expect((await exportReferenceUrls(run)).exit_code).toBe(0);
  const target = join(datasetDir, "extractions", "run", "articles.json");
  const once = await readFile(target, "utf8");
  const rows = JSON.parse(once);
  const meta = await json(join(datasetDir, "extractions", "run", "metadata.json"));
  expect([rows.length, meta.extraction_totals.unique_attempted]).toEqual([7, 6]);
  expect((await exportReferenceUrls(run)).exit_code).toBe(0);
  expect(await readFile(target, "utf8")).toBe(once);
  expect(await extractionFaults(root, datasetDir, "run")).toEqual([]);
  rows[0].text += "a sentence nobody published\n";
  await writeFile(target, JSON.stringify(rows));
  expect(await extractionFaults(root, datasetDir, "run")).toContain("line 1 carries a digest its text does not match");
});

test("a sample takes one article a publisher, fills what short groups cannot, and names its source", async () => {
  const { root, datasetDir } = await imported("select");
  await savedRun(datasetDir);
  await exportReferenceUrls({ root, datasetDir, local: localConfig(), runId: "run" });
  const local = localConfig({ selection: { rows_per_domain_target: 1, rows_max: 10 } });
  const select = { root, datasetDir, local, runId: "run", selectionId: "first", cleanId: null };
  expect((await selectReferenceUrls({ ...select, runId: "missing" })).exit_code).toBe(1);
  expect((await selectReferenceUrls(select)).exit_code).toBe(0);
  const rows = await json(join(datasetDir, "selections", "first", "urls.json"));
  const meta = await json(join(datasetDir, "selections", "first", "metadata.json"));
  expect(rows.every((row: any) => !("text" in row))).toBe(true);
  expect(meta.selection_totals.groups).toBe(6);
  expect(meta.selection_totals.extraction_sha256).toBe(meta.input_sha256);
  const pools = new Map([["a", ["a-0"]], ["b", ["b-0", "b-1", "b-2", "b-3", "b-4"]], ["c", ["c-0", "c-1", "c-2"]]]);
  expect(Object.fromEntries(allocate(pools, 2, 6, true))).toEqual({ a: ["a-0"], b: ["b-0", "b-1", "b-2"], c: ["c-0", "c-1"] });
  expect([...allocate(pools, 2, 6, false).values()].flat()).toHaveLength(5);
});

test("cleaning removes what one outlet repeats and keeps an article the rule would empty", async () => {
  const root = join(SCRATCH, "clean");
  const datasetDir = join(root, "set");
  const openings = [
    "The port authority said the dredging contract had been awarded to a local firm.",
    "Rainfall across the northern districts was the heaviest recorded since the war.",
    "Shares in the tool maker fell after it named a new chief financial officer.",
    "Two researchers published a paper arguing the census undercounts rural workers.",
    "The regulator opened an inquiry into how the utility bills its oldest customers.",
    "A committee recommended the bridge be closed to freight until spring at least.",
  ];
  const furniture = ["Disclaimer: nothing here is advice and the publisher accepts no liability.",
    "Subscribe now to receive our weekly letter, free, every single Tuesday."];
  const rows = [...openings, null].map((opening, index) => {
    const url = `https://outlet.example.com/p/story-${index}`;
    const text = opening === null ? "Too short.\n" : [
      opening,
      `Officials would not say when the decision was taken or by whom, case ${index}.`,
      `The written record for ${opening.split(" ")[1]} number ${index} runs to many pages.`,
      ...furniture, "",
    ].join("\n");
    return {
      source_line: index + 1, source_url: url, canonical_url: url, url_key: sha(url), source_domain: "example.com",
      host: "outlet.example.com", publisher: "outlet", status: "ok", text, article_words: text.split(/\s+/).filter(Boolean).length,
      article_sha256: sha(text), extracted_at: "2026-09-13T09:00:01Z", extractor_version: "reader",
      sanitizer_version: "cleaner",
    };
  });
  await mkdir(join(datasetDir, "extractions", "run"), { recursive: true });
  await writeFile(join(datasetDir, "extractions", "run", "articles.json"), JSON.stringify(rows));
  const clean = async (cleanId: string, settings: Record<string, unknown>) => {
    const local = localConfig({ cleaning: { words_min: 10, ...settings } });
    await cleanReferenceUrls({ root, datasetDir, local, runId: "run", cleanId });
    return {
      rows: await json(join(datasetDir, "cleaned", cleanId, "articles.json")),
      totals: (await json(join(datasetDir, "cleaned", cleanId, "metadata.json"))).cleaning_totals,
    };
  };
  const first = await clean("first", {});
  expect(first.rows).toHaveLength(6);
  expect(first.rows.every((row: any) => !row.text.includes("Disclaimer") && row.article_sha256 === sha(row.text))).toBe(true);
  expect(first.totals.lines_removed).toBe(12);
  expect(first.totals.removed_lines.outlet).toEqual([...furniture].sort());
  expect(first.totals.dropped_by_flag.short).toBe(1);
  const guarded = await clean("guarded", { max_removed_share: 0.1 });
  expect(guarded.totals.over_cleaned).toBe(6);
  expect(guarded.rows.every((row: any) => row.text.includes("Disclaimer") && row.quality_flags.includes("over_cleaned"))).toBe(true);
});
