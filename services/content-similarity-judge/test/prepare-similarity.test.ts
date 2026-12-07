/** Exercise prepared file handoff, fit and outstanding repair dates without a model. */
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { COUNCIL_FILE_VERSION, type CouncilCell } from "@idhazh/common-contracts";
import { COUNCIL_DIRECTORY, measureBytes } from "@idhazh/serve-pipeline-apis/council-files";
import { stringify } from "csv-stringify/sync";
import { loadSimilarityPreparation, type CouncilLedgerRead } from "../src/prepare-similarity";
import { DRAW_COLUMNS, readPairCsv, readPreparedPairs, similaritySlots } from "../src/read-prepared-pairs";
import { SIMILARITY_JUDGE_ID } from "../src/declare-similarity-shard";

const configRoot = join(import.meta.dir, "../../../config");
const date = "2026-12-05";
const cell: CouncilCell = {
  date, attempt: 2, run_id: "2026-12-07-1000", git_sha: "c".repeat(40), judge_id: SIMILARITY_JUDGE_ID, shard: 0, shards: 3,
};
const at = `${date}T00:00:00Z`;
const url = (story: string) => `https://paper.example/${story}`;
const sha = (text: string) => measureBytes(Buffer.from(text)).sha256;
const addresses = (left: string, right: string) => [sha(url(left)), sha(url(right))].sort().join("");
const pairKey = (left: string, right: string) => sha(addresses(left, right));
const item = (ordinal: number, story: string, title: string, published_at: string | null = at, summary = `Reporting about ${story}.`) =>
  ({ item_id: `world-${String(ordinal).padStart(2, "0")}`, title, summary, published_at, vertical: "world",
    source_url: url(story), source_id: story, source_name: story, band: "high", rank_score: 1, introduced_by_run: 1 });

async function write(path: string, contents: string | Buffer) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, contents);
}
async function writeDay(root: string, date: string, entries: ReturnType<typeof item>[], terms: readonly number[][] | null) {
  const vectors = terms === null ? null : {
    model_id: "all-minilm-l6-v2-quantized", dimensions: 384, dtype: "int8",
    vectors: Object.fromEntries(entries.map(({ item_id }, index) => {
      const bytes = Buffer.alloc(384);
      terms[index]!.forEach((value, offset) => bytes.writeInt8(value, offset));
      return [item_id, bytes.toString("base64")];
    })),
  };
  await write(join(root, "frontend", "public", "digest", ...date.split("-"), "digest.json"), JSON.stringify({
    version: "2026-12-03", date, generated_at: `${date}T06:00:00Z`, partial: false,
    items_planned: entries.length, items_failed: 0,
    runs: [{ n: 1, at: `${date}T06:00:00Z`, items_added: entries.length }],
    verticals: [{ id: "world", display_name: "World", count: entries.length }], items: entries, embeddings: vectors,
  }));
}

test("prepares verified slice-dealt shards, and an updated receipt cannot authorize swapping a pair", async () => {
  const root = join(relative(process.cwd(), import.meta.dir), `.similarity-${randomUUID()}`);
  const read: CouncilLedgerRead = async () => ({ rows: [], complete: true });
  try {
    await writeDay(root, date, [
      item(1, "harbor-one", "Stra\u00dfe reaches \uff12\u0665 percent"),
      item(2, "harbor-two", "STRASSE reaches 25 percent"),
      item(3, "riverside", "Flood barriers installed", null),
      item(4, "placeholder", "Pending", at, "\u{10d40}"),
    ], [[127, 0], [120, 35], [80, 100], [127, 0]]);
    await writeDay(root, "2026-12-04", [
      item(0, "harbor-two", "Road crew arrives", "2026-12-04T00:00:00Z"),
      item(5, "storm", "Storm approaches", "2026-12-03T12:00:00Z"),
      item(6, "too-old", "Prior weather system", "2026-12-03T11:59:59Z"),
    ], [[1, 127], [-127, 0], [-127, 0]]);

    const service = await loadSimilarityPreparation(root, configRoot, read);
    const { ready, files } = await service.prepare({ cell, trial: true });
    const slots = similaritySlots(cell, true);
    expect(ready).toBe(true);
    expect(files.map(file => file.path)).toEqual([slots.draw, slots.pool, slots.sampling]);
    const rows = readPairCsv(files[0]!.bytes);
    expect(rows.some((row, index) => Number(row.work_part_index) !== index % cell.shards)).toBe(true);
    expect(new Set(rows.map(row => row.pair_key))).toEqual(new Set([
      pairKey("harbor-one", "harbor-two"), pairKey("harbor-one", "riverside"), pairKey("harbor-two", "riverside"),
      pairKey("harbor-one", "storm"), pairKey("harbor-two", "storm"),
    ]));
    const headline = rows.find(row => row.pair_key === pairKey("harbor-one", "harbor-two"));
    expect(headline?.headline).toBe("True");
    expect(headline?.similarity_score).toBe("1.0");
    const pool = JSON.parse(files[1]!.bytes.toString("utf8"));
    expect(pool.histogram.counts.reduce((total: number, count: number) => total + count, 0)).toBe(5);

    const destination = join(root, COUNCIL_DIRECTORY, slots.invocation);
    const publish = async (payloads: typeof files) => {
      await Promise.all(payloads.map(({ path, bytes }) => write(join(destination, path), bytes)));
      const { shard: _shard, ...invocation } = cell;
      const bytes = Buffer.from(JSON.stringify({ ...invocation, version: COUNCIL_FILE_VERSION, state: "ready",
        files: payloads.map(({ path, bytes }) => ({ path, ...measureBytes(bytes) })) }));
      await write(join(destination, slots.receipt), bytes);
      return measureBytes(bytes).sha256;
    };
    const receiptSha = await publish(files);
    const sharded = await Promise.all([0, 1, 2].map(shard => readPreparedPairs(root, { ...cell, shard }, true, receiptSha)));
    expect(sharded.flatMap(shard => shard.rows).map(row => row.pair_key).sort()).toEqual(rows.map(row => row.pair_key).sort());
    const changed = rows.map((row, index) => index === 1
      ? { ...row, work_part_index: String((Number(row.work_part_index) + 1) % cell.shards) } : row);
    const bytes = Buffer.from(stringify(changed, { columns: [...DRAW_COLUMNS], header: true, record_delimiter: "\n" }));
    const substituted = await publish([{ path: slots.draw, bytes }, ...files.slice(1)]);
    await expect(readPreparedPairs(root, cell, true, substituted)).rejects.toThrow("invalid slice-dealt shard assignment");
    const wrongAttempt = Buffer.from(JSON.stringify({ ...JSON.parse(files[2]!.bytes.toString("utf8")), attempt: cell.attempt + 1 }));
    const wrongDeclaration = await publish([...files.slice(0, 2), { path: slots.sampling, bytes: wrongAttempt }]);
    await expect(readPreparedPairs(root, cell, true, wrongDeclaration)).rejects.toThrow("different attempt");
    const legacyReceipt = await publish([{ path: slots.legacy, bytes }]);
    expect((await readPreparedPairs(root, cell, true, legacyReceipt)).total).toBe(rows.length);

    const quiet = { ...cell, date: "2026-12-06" };
    const missing = await service.prepare({ cell: quiet, trial: false });
    expect(missing.ready).toBe(false);
    expect(missing.files.map(file => file.path)).toEqual([similaritySlots(quiet, false).draw]);
    expect(readPairCsv(missing.files[0]!.bytes)).toEqual([]);
    await writeDay(root, quiet.date, [item(7, "no-vectors", "Published without vectors")], null);
    const vectorless = await service.prepare({ cell: quiet, trial: false });
    expect(vectorless.ready).toBe(false);
    expect(vectorless.files.map(file => file.path)).toEqual([similaritySlots(quiet, false).draw, similaritySlots(quiet, false).pool]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("repairs newest unfiled dates without retrying a quiet day already repaired in raw storage", async () => {
  const stored = (date: string) => ({ date, run_id: `${date}-1000`, attempt: 1, row: {
    version: "2026-11-18", date, run_id: `${date}-1000`, work_part_index: 0,
    ...Object.fromEntries(["left_url_key", "right_url_key"].map((field, index) =>
      [field, addresses("alpha", "beta").slice(index * 64, (index + 1) * 64)])),
    pair_key: pairKey("alpha", "beta"), scorer_model: "all-minilm-l6-v2-quantized", cosine_weight: 1,
    similarity_score: 0.1, cosine: 0.1, headline: false, bucket: "fully_dissimilar", slice_low: -1, slice_high: 0.64,
    slice_pairs_available: 8, slice_pairs_judged: 2, slice_pairs_usable: 1, sampling_chance: 0.125,
    lower_threshold_in_force: 0.7, upper_threshold_in_force: 0.85,
  } });
  const compacted = [stored("2026-12-04"), stored("2026-12-05")];
  const postCompaction = [stored("2026-12-03")];
  const read: CouncilLedgerRead = async (ledger, dates, options) => {
    if (ledger !== "pair-verdicts") throw new Error("Scheduling must only read pair verdicts");
    return { complete: true, rows: (options?.rawOnly ? postCompaction : compacted).filter(row => dates.includes(row.date)) };
  };
  const service = await loadSimilarityPreparation(".", configRoot, read);
  expect(() => service.checkFit(1, 300)).toThrow("known-answer pairs");
  expect(await service.schedule({ anchor_date: date, window: [
    "2026-12-01", "2026-12-04", "2026-12-02", date, "2026-12-03",
  ], max_dates: 2, max_older_dates: 3, shards: 8, shard_seconds: 18_300 })).toEqual([date, "2026-12-02"]);
});
