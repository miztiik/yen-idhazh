/** The chunked compact writer: one row group per chunk, a digest equal to digestRows, and a verified read-back. */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { tableFromIPC } from "apache-arrow";
import { readMetadata, readParquet } from "parquet-wasm/esm";
import { z } from "zod";
import { DateStampSchema, RowIdentitySchema, WriterIdentitySchema } from "@idhazh/common-contracts";
import type { RowIdentity } from "@idhazh/common-contracts";
import {
  appendIdentityColumns, countParquetRows, createUnitId, describeObjectSchema, digestRows, initializeParquetWasm,
  persistLedger,
} from "@idhazh/ledger-file-writer";
import type { LedgerRegistration, LedgerSettings, StoredLedgerRow } from "@idhazh/ledger-file-writer";
import { CompactLedgerWriteError } from "../src/compact-ledger-write-error";
import { buildStoredCompactRow } from "../src/row-identity";
import { readLedgerParquet } from "../src/read-parquet";
import { verifyCompactLedgerFile } from "../src/verify-compact-ledger-file";
import { writeCompactLedgerFile } from "../src/write-compact-ledger-file";
import type { CompactChunk } from "../src/write-compact-ledger-file";
import { writeFileAfterCheck } from "../src/write-file-after-check";
import { MAX_CELLS_PER_WRITE_CALL, resolveWriteLimits } from "../src/parquet/wasm-write-limits";
import { fileURLToPath } from "node:url";

const PACKAGE_ROOT = fileURLToPath(new URL("..", import.meta.url));

// A write compiles the wasm engine and decodes what it wrote; a saturated host needs more than the package's 30 s.
setDefaultTimeout(60_000);

const LEDGER = "feed-health";
const SETTINGS: LedgerSettings = { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" };
const REGISTRY_ENTRY: LedgerRegistration = {
  name: LEDGER, family: LEDGER, grain: "raw-and-compact", lifecycle_status: "active", prefix: [LEDGER],
};
const COMPACTION = WriterIdentitySchema.parse({
  run_id: "2026-12-21-1", attempt: 1, job: "run-tasks", pipeline_name: null, task_name: null, shard: 0,
  producer: "gardener.tasks.compaction", git_sha: "a".repeat(40),
});
const RAW_WRITER = { run_id: "2026-03-02-7", attempt: 1, job: "plan" as const, pipeline_name: null, task_name: null, shard: 0, producer: "stages.plan" };
const PINNED_MS = 1_766_275_200_000;
const YEAR = { tier: "compact", period: "yearly", covers: "2026", builtFrom: 3 } as const;

// A generic-format fixture exercising nulls, lists, nested structs, unicode and floats; not a persisted contract.
const FixtureSchema = z.strictObject({
  date: DateStampSchema, title: z.string(), score: z.number().finite(), count: z.int(), flag: z.boolean(),
  note: z.string().nullable(), tags: z.array(z.string()),
  evidence: z.strictObject({ value: z.number().finite().nullable(), steps: z.array(z.strictObject({ name: z.string(), n: z.int() })) }).nullable(),
});
type Fixture = z.infer<typeof FixtureSchema>;
const FIXTURE_CONTRACT = { schema: FixtureSchema, schemaVersion: "2026-12-21" };
const FIXTURE_COLUMNS = appendIdentityColumns(describeObjectSchema(FixtureSchema).fields);

function identityFor(date: string, ledger: string = LEDGER): RowIdentity {
  const { producer, ...writer } = RAW_WRITER;
  return RowIdentitySchema.parse({
    ledger, covers: date, ...writer,
    unit_id: createUnitId({
      ledger, covers: date, runId: RAW_WRITER.run_id, job: RAW_WRITER.job, pipelineName: null, taskName: null,
      shard: 0, producer,
    }),
  });
}
function fixtureRow(date: string, index: number): StoredLedgerRow<Fixture> {
  return {
    identity: identityFor(date),
    row: FixtureSchema.parse({
      date, title: index % 4 === 0 ? "Caf\u00e9 \u6771\u4eac \ud83d\ude00" : `title ${index}`,
      score: index % 3 === 0 ? -0.0 : index / 7 + 1e-7, count: index * 3, flag: index % 2 === 0,
      note: index % 3 === 1 ? null : `n"\\${index}\u007f`,
      tags: index % 5 === 0 ? [] : [`t${index}`, "na\u00efve"],
      evidence: index % 4 === 2 ? null : { value: index % 2 === 0 ? null : 1e20, steps: index % 3 === 0 ? [] : [{ name: `s${index}`, n: index }] },
    }),
  };
}
function monthChunk(month: string, count: number, offset = 0): CompactChunk<Fixture> {
  return {
    label: month,
    rows: Array.from({ length: count }, (_, index) => fixtureRow(`${month}-${String(1 + (index % 28)).padStart(2, "0")}`, offset + index)),
  };
}
function storedRecords(chunks: readonly CompactChunk<Fixture>[], period: typeof YEAR = YEAR) {
  return chunks.flatMap(chunk => chunk.rows.map(row =>
    buildStoredCompactRow(row, FixtureSchema, LEDGER, period)));
}
async function withRoot<T>(run: (root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), "compact-writer-"));
  try { return await run(root); } finally { await rm(root, { recursive: true, force: true }); }
}
function writeFixture(root: string, chunks: CompactChunk<Fixture>[] | AsyncIterable<CompactChunk<Fixture>>, extra: Record<string, unknown> = {}) {
  return writeCompactLedgerFile<Fixture>({
    ledger: LEDGER, registryEntry: REGISTRY_ENTRY, ledgerSettings: SETTINGS, outputRoot: root, period: YEAR,
    writerContext: COMPACTION, rowContract: FIXTURE_CONTRACT, chunks, nowMs: PINNED_MS, ...extra,
  });
}
async function footerOf(bytes: Uint8Array) {
  await initializeParquetWasm();
  const metadata = readMetadata(bytes);
  const groups = metadata.rowGroups().map(group => { const rows = group.numRows(); group.free(); return rows; });
  const footer = metadata.fileMetadata();
  const result = { groups, rows: footer.numRows(), keyValues: new Map([...footer.keyValueMetadata()].map(([key, value]) => [String(key), String(value)])) };
  footer.free();
  metadata.free();
  return result;
}
async function groupDates(bytes: Uint8Array, group: number): Promise<string[]> {
  const table = tableFromIPC(readParquet(bytes, { rowGroups: [group], columns: ["date"] }).intoIPCStream());
  return table.toArray().map(row => String(row.date));
}

describe("writeCompactLedgerFile", () => {
  test("writes one row group per non-empty chunk, in order, with each group's dates inside its chunk", async () => {
    await withRoot(async root => {
      const chunks = [monthChunk("2026-01", 5), monthChunk("2026-02", 3, 5), { label: "2026-02-empty", rows: [] }, monthChunk("2026-03", 1, 8)];
      async function* lazily() { for (const chunk of chunks) yield chunk; }
      const written = await writeFixture(root, lazily());
      expect(written.rowGroups).toBe(3);
      expect(written.file.path).toBe("compact/feed-health/yearly/2026/2026.parquet");
      expect(written.file.row_count).toBe(9);
      const bytes = await readFile(join(root, ...written.file.path.split("/")));
      expect(bytes.byteLength).toBe(written.bytes);
      expect(new Bun.CryptoHasher("sha256").update(bytes).digest("hex")).toBe(written.file_sha256);
      const footer = await footerOf(bytes);
      expect(footer.groups).toEqual([5, 3, 1]);
      expect(footer.rows).toBe(9);
      expect(await countParquetRows(bytes)).toBe(9);
      for (const [group, month] of ["2026-01", "2026-02", "2026-03"].entries()) {
        const dates = await groupDates(bytes, group);
        expect(dates.every(date => date.startsWith(`${month}-`))).toBe(true);
      }
      expect(footer.keyValues.get("content_sha256")).toBe(written.file.content_sha256);
      expect(footer.keyValues.get("tier")).toBe("compact");
      expect(footer.keyValues.get("built_from")).toBe("3");
    });
  });

  test("writes a month from one chunk per day at the month's own path and refuses a day outside it", async () => {
    await withRoot(async root => {
      const month = { tier: "compact", period: "monthly", covers: "2026-03", builtFrom: 2 } as const;
      const day = (date: string, count: number, offset = 0): CompactChunk<Fixture> => ({
        label: date, rows: Array.from({ length: count }, (_, index) => fixtureRow(date, offset + index)),
      });
      const written = await writeFixture(root, [day("2026-03-01", 2), day("2026-03-02", 3, 2)], { period: month });
      expect(written.file.path).toBe("compact/feed-health/monthly/2026/03.parquet");
      expect(written.rowGroups).toBe(2);
      const bytes = await readFile(join(root, ...written.file.path.split("/")));
      expect(await groupDates(bytes, 1)).toEqual(["2026-03-02", "2026-03-02", "2026-03-02"]);
      await expect(writeFixture(root, [day("2026-04-01", 1)], { period: month })).rejects.toMatchObject({ reason: "chunk-refused" });
    });
  });

  test("returns a digest equal to digestRows over the concatenated rows, and the file reads back as the same rows", async () => {
    await withRoot(async root => {
      const chunks = [monthChunk("2026-01", 40), monthChunk("2026-02", 300, 40), monthChunk("2026-03", 1, 340)];
      const written = await writeFixture(root, chunks);
      const stored = storedRecords(chunks);
      expect(written.file.content_sha256).toBe(digestRows(stored, FIXTURE_COLUMNS));
      const read = await readLedgerParquet(join(root, ...written.file.path.split("/")), LEDGER, FIXTURE_CONTRACT);
      expect(read.rows.map(row => row.row)).toEqual(chunks.flatMap(chunk => chunk.rows.map(row => row.row)));
      expect(read.rows.map(row => row.identity)).toEqual(chunks.flatMap(chunk => chunk.rows.map(row => row.identity)));
      expect(read.envelope.content_sha256).toBe(written.file.content_sha256);
      expect(read.envelope.built_from).toBe(3);
      expect(read.envelope.identity.producer).toBe("gardener.tasks.compaction");
    });
  });

  test("replaces the period's earlier file in one step when it is written again", async () => {
    await withRoot(async root => {
      const first = await writeFixture(root, [monthChunk("2026-01", 3)]);
      const second = await writeFixture(root, [monthChunk("2026-01", 3), monthChunk("2026-02", 2, 3)]);
      expect(second.file.path).toBe(first.file.path);
      const bytes = await readFile(join(root, ...second.file.path.split("/")));
      expect(bytes.byteLength).toBe(second.bytes);
      expect((await footerOf(bytes)).groups).toEqual([3, 2]);
    });
  });

  test("an empty period is a typed file with every column and no row groups", async () => {
    await withRoot(async root => {
      for (const chunks of [[], [{ label: "2026-01", rows: [] }]]) {
        const written = await writeFixture(root, chunks);
        expect(written.rowGroups).toBe(0);
        expect(written.file.row_count).toBe(0);
        expect(written.file.content_sha256).toBe(digestRows([], FIXTURE_COLUMNS));
        const bytes = await readFile(join(root, ...written.file.path.split("/")));
        const footer = await footerOf(bytes);
        expect(footer.groups).toEqual([]);
        expect(footer.rows).toBe(0);
        const table = tableFromIPC(readParquet(bytes).intoIPCStream());
        expect(table.schema.fields.map(field => field.name)).toEqual(FIXTURE_COLUMNS.map(column => column.name));
      }
    });
  });

  test("writes the same footer, file identifiers and rows as the one-group compact writer", async () => {
    await withRoot(async root => {
      const chunks = [monthChunk("2026-01", 12), monthChunk("2026-02", 7, 12)];
      const chunked = await writeFixture(join(root, "chunked"), chunks);
      const reference = await persistLedger<Fixture>({
        ledger: LEDGER, rowContract: FIXTURE_CONTRACT, outputRoot: join(root, "reference"), registryEntry: REGISTRY_ENTRY,
        ledgerSettings: SETTINGS, writerContext: COMPACTION, period: YEAR, writtenAtMs: PINNED_MS,
        rows: chunks.flatMap(chunk => chunk.rows),
      });
      if (reference.status !== "written") throw new Error("the reference file was not written");
      const single = reference.files[0]!;
      expect(chunked.file).toEqual(single);
      const [left, right] = await Promise.all([
        readFile(join(root, "chunked", ...chunked.file.path.split("/"))),
        readFile(join(root, "reference", ...single.path.split("/"))),
      ]);
      const [chunkedFooter, referenceFooter] = [await footerOf(left), await footerOf(right)];
      expect(chunkedFooter.keyValues).toEqual(referenceFooter.keyValues);
      expect(chunkedFooter.groups).toEqual([12, 7]);
      expect(referenceFooter.groups).toEqual([19]);
      const read = (file: string, path: string) => readLedgerParquet(join(root, file, ...path.split("/")), LEDGER, FIXTURE_CONTRACT);
      expect((await read("chunked", chunked.file.path)).rows).toEqual((await read("reference", single.path)).rows);
    });
  });

  test("refuses a call whose cells or Arrow bytes pass the limit, writing nothing", async () => {
    await withRoot(async root => {
      const chunks = [monthChunk("2026-01", 4)];
      const columns = FIXTURE_COLUMNS.length;
      await expect(writeFixture(root, chunks, { limits: { maxCells: 4 * columns - 1 } })).rejects.toMatchObject({ reason: "write-too-large" });
      await expect(writeFixture(root, chunks, { limits: { maxArrowBytes: 100 } })).rejects.toMatchObject({ reason: "write-too-large" });
      const fits = await writeFixture(root, chunks, { limits: { maxCells: 4 * columns, maxArrowBytes: 10_000_000 } });
      expect(fits.rowGroups).toBe(1);
      expect(() => resolveWriteLimits({ maxCells: 0 })).toThrow("positive safe integer");
      expect(resolveWriteLimits({ maxCells: MAX_CELLS_PER_WRITE_CALL * 2 }).maxCells).toBe(MAX_CELLS_PER_WRITE_CALL);
    });
    await withRoot(async root => {
      await expect(writeFixture(root, [monthChunk("2026-01", 4)], { limits: { maxCells: 1 } })).rejects.toBeInstanceOf(CompactLedgerWriteError);
      expect(existsSync(join(root, "compact"))).toBe(false);
    });
  });

  test("refuses a file over the caller's byte limit before it writes or replaces anything", async () => {
    await withRoot(async root => {
      const chunks = [monthChunk("2026-01", 3), monthChunk("2026-02", 2, 3)];
      const sized = await writeFixture(join(root, "sized"), chunks);
      await expect(writeFixture(join(root, "fresh"), chunks, { maxFileBytes: sized.bytes - 1 })).rejects.toMatchObject({ reason: "file-too-large" });
      expect(existsSync(join(root, "fresh"))).toBe(false);
      const earlier = await writeFixture(root, [monthChunk("2026-01", 3)]);
      const target = join(root, ...earlier.file.path.split("/"));
      const before = await readFile(target);
      await expect(writeFixture(root, chunks, { maxFileBytes: sized.bytes - 1 })).rejects.toMatchObject({ reason: "file-too-large" });
      expect(await readFile(target)).toEqual(before);
      const exact = await writeFixture(root, chunks, { maxFileBytes: sized.bytes });
      expect(exact.bytes).toBe(sized.bytes);
      await expect(writeFixture(root, chunks, { maxFileBytes: 0 })).rejects.toThrow("maxFileBytes");
    });
  });

  test("refuses a bad chunk by label, naming no cell, and leaves nothing on disk", async () => {
    await withRoot(async root => {
      const good = monthChunk("2026-01", 2);
      const refusal = async (chunks: CompactChunk<Fixture>[], overrides: Record<string, unknown> = {}) => {
        try { await writeFixture(root, chunks, overrides); } catch (error) { if (error instanceof CompactLedgerWriteError) return error; throw error; }
        throw new Error("expected a refusal");
      };
      const wrongType = { ...good.rows[0]!, row: { ...good.rows[0]!.row, count: "SECRET-CELL" } } as never;
      const first = await refusal([good, { label: "2026-02", rows: [wrongType] }]);
      expect(first.reason).toBe("chunk-refused");
      expect(first.message).toContain("2026-02");
      expect(first.message).toContain("count");
      expect(first.message).not.toContain("SECRET-CELL");
      const other = await refusal([{ label: "2026-02", rows: [{ identity: identityFor("2026-02-03", "seen"), row: good.rows[0]!.row }] }]);
      expect(other.reason).toBe("chunk-refused");
      const outside = await refusal([{ label: "2025-12", rows: [{ identity: identityFor("2025-12-31"), row: { ...good.rows[0]!.row, date: "2025-12-31" } }] }]);
      expect(outside.message).toContain("requested period");
      for (const label of ["", "two\nlines", "x".repeat(201), "caf\u00e9"]) {
        expect((await refusal([{ label, rows: [] }])).reason).toBe("chunk-refused");
      }
      expect((await refusal([{ label: "no-identity", rows: [{ row: good.rows[0]!.row } as never] }])).reason).toBe("chunk-refused");
      expect(existsSync(join(root, "compact"))).toBe(false);
    });
  });

  test("refuses a member an optional field left out, because a stored column has no absent state", async () => {
    await withRoot(async root => {
      const schema = z.strictObject({ date: DateStampSchema, detail: z.strictObject({ a: z.int(), b: z.string().optional() }) });
      const row = { identity: identityFor("2026-01-05"), row: schema.parse({ date: "2026-01-05", detail: { a: 1 } }) };
      await expect(writeCompactLedgerFile({
        ledger: LEDGER, registryEntry: REGISTRY_ENTRY, ledgerSettings: SETTINGS, outputRoot: root, period: YEAR,
        writerContext: COMPACTION, rowContract: { schema, schemaVersion: "2026-12-21" }, chunks: [{ label: "2026-01", rows: [row] }],
      })).rejects.toThrow("detail.b is missing");
      expect(existsSync(join(root, "compact"))).toBe(false);
    });
  });

  test("leaves planner ledgers to their own maintainer", async () => {
    await withRoot(async root => {
      await expect(writeCompactLedgerFile<Fixture>({
        ledger: "plan-runs", registryEntry: { name: "plan-runs", family: "feed-ingest-plan", grain: "raw-and-compact", lifecycle_status: "active", prefix: ["feed-ingest-plan", "plan-runs"] },
        ledgerSettings: SETTINGS, outputRoot: root, period: YEAR, writerContext: COMPACTION, rowContract: FIXTURE_CONTRACT, chunks: [], nowMs: PINNED_MS,
      })).rejects.toThrow();
      expect(existsSync(join(root, "compact"))).toBe(false);
    });
  });

  test("a pinned nowMs fixes every written value: the groups and file are the same, the footer only reorders its keys", async () => {
    await withRoot(async root => {
      const chunks = [monthChunk("2026-01", 6), monthChunk("2026-02", 4, 6)];
      const first = await writeFixture(join(root, "a"), chunks);
      const second = await writeFixture(join(root, "b"), chunks);
      expect(second.file).toEqual(first.file);
      expect(second.bytes).toBe(first.bytes);
      const [one, two] = await Promise.all([
        readFile(join(root, "a", ...first.file.path.split("/"))), readFile(join(root, "b", ...second.file.path.split("/"))),
      ]);
      // Parquet ends with the footer, its length (4 bytes, little-endian) and PAR1; everything before is the row groups.
      const groupsEnd = (bytes: Uint8Array) => bytes.byteLength - 8 - Buffer.from(bytes).readUInt32LE(bytes.byteLength - 8);
      expect(groupsEnd(one)).toBe(groupsEnd(two));
      expect(Buffer.compare(one.subarray(0, groupsEnd(one)), two.subarray(0, groupsEnd(two)))).toBe(0);
      expect((await footerOf(one)).keyValues).toEqual((await footerOf(two)).keyValues);
    });
  });

  test("a pinned nowMs gives byte-identical files in two fresh processes", async () => {
    const days = ["2026-01-05", "2026-01-20", "2026-02-11", "2026-03-30"];
    const identityOf = (date: string, index: number) => ({
      ledger: "task-performance", covers: date, run_id: `${date}-1`, attempt: 1, job: null, pipeline_name: "digest", task_name: "work",
      shard: 0, unit_id: createUnitId({ ledger: "task-performance", covers: date, runId: `${date}-1`, job: null, pipelineName: "digest", taskName: "work", shard: 0, producer: `tests.task-performance-${index}` }),
    });
    const rowOf = (date: string, index: number) => ({
      version: "2026-12-11", date, run_id: `${date}-1`, pipeline_name: "digest", task_name: "work", shard: 0,
      task_kind: "workflow-task", outcome: "success", elapsed_ms: 100 + index,
    });
    const request = JSON.stringify({
      nowMs: PINNED_MS, period: { tier: "compact", period: "yearly", covers: "2026", builtFrom: 4 }, writerContext: COMPACTION,
      registryEntry: { name: "task-performance", family: "task-performance", grain: "raw-and-compact", lifecycle_status: "active", prefix: ["task-performance"] },
      ledgerSettings: SETTINGS,
      chunks: ["2026-01", "2026-02", "2026-03"].map(month => ({
        label: month, rows: days.filter(day => day.startsWith(month)).map(day => ({ identity: identityOf(day, days.indexOf(day)), row: rowOf(day, days.indexOf(day)) })),
      })),
    });
    await withRoot(async root => {
      const run = async (name: string) => {
        const child = Bun.spawn([process.execPath, "run", "test/write-chunked-compact-year.ts", join(root, name)], {
          cwd: PACKAGE_ROOT, stdin: new TextEncoder().encode(request), stdout: "pipe", stderr: "pipe",
        });
        const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
        if (code !== 0) throw new Error(`the child writer failed: ${err}`);
        return JSON.parse(out) as { file: { path: string }; rowGroups: number; file_sha256: string };
      };
      const [one, two] = await Promise.all([run("one"), run("two")]);
      expect(one.rowGroups).toBe(3);
      expect(two.file_sha256).toBe(one.file_sha256);
      expect(Buffer.compare(await readFile(join(root, "one", ...one.file.path.split("/"))), await readFile(join(root, "two", ...two.file.path.split("/"))))).toBe(0);
    });
  }, 120_000);
});

describe("compact file read-back", () => {
  const expectationFor = (written: Awaited<ReturnType<typeof writeFixture>>, groupRows: number[]) => ({
    columns: FIXTURE_COLUMNS, contentSha256: written.file.content_sha256, groupRows,
    envelope: { ledger: LEDGER, covers: "2026", period: "yearly" as const, fileId: written.file.file_id, unitId: written.file.unit_id! },
  });

  test("refuses a file whose footer digest, a stored value or its row groups differ from what was written", async () => {
    await withRoot(async root => {
      const chunks = [monthChunk("2026-01", 6), monthChunk("2026-02", 3, 6)];
      // Uncompressed pages keep each string's bytes searchable, so a value can be changed in place.
      const written = await writeFixture(root, chunks, { ledgerSettings: { ...SETTINGS, compression_compact: "none" } });
      const intact = new Uint8Array(await readFile(join(root, ...written.file.path.split("/"))));
      const expectation = expectationFor(written, [6, 3]);
      await verifyCompactLedgerFile(intact, expectation);
      const refusal = async (bytes: Uint8Array, held = expectation) => {
        try { await verifyCompactLedgerFile(bytes, held); } catch (error) { if (error instanceof CompactLedgerWriteError) return error; throw error; }
        throw new Error("expected a refusal");
      };
      const digestAt = Buffer.from(intact).indexOf(written.file.content_sha256);
      expect(digestAt).toBeGreaterThan(0);
      const footerFlip = Uint8Array.from(intact);
      footerFlip[digestAt] = footerFlip[digestAt] === 0x30 ? 0x31 : 0x30;
      expect((await refusal(footerFlip)).reason).toBe("read-back");
      const valueAt = Buffer.from(intact).indexOf("title 1");
      expect(valueAt).toBeGreaterThan(0);
      const valueFlip = Uint8Array.from(intact);
      valueFlip[valueAt + "title ".length] = "7".charCodeAt(0);
      const changed = await refusal(valueFlip);
      expect(changed.reason).toBe("read-back");
      expect(changed.message).toContain("digest");
      expect((await refusal(intact, expectationFor(written, [6, 2]))).message).toContain("row groups");
      expect((await refusal(intact.subarray(0, intact.byteLength - 20))).reason).toBe("read-back");
      expect((await refusal(new Uint8Array(32))).reason).toBe("read-back");
      expect((await refusal(intact, { ...expectation, envelope: { ...expectation.envelope, covers: "2027" } })).message).toContain("covers");
      expect((await refusal(intact, { ...expectation, columns: FIXTURE_COLUMNS.slice(1) })).reason).toBe("read-back");
    });
  });

  test("places a file at its target only after the check of its bytes on disk passes", async () => {
    await withRoot(async root => {
      const target = join(root, "period.parquet");
      await writeFile(target, "old period");
      let held = "";
      await expect(writeFileAfterCheck(target, Buffer.from("bad period"), async (bytes, temporaryPath) => {
        held = temporaryPath;
        expect(Buffer.from(bytes).toString()).toBe("bad period");
        throw new Error("the bytes differ");
      })).rejects.toThrow("the bytes differ");
      expect(await Bun.file(target).text()).toBe("old period");
      expect(existsSync(held)).toBe(false);
      const placed = await writeFileAfterCheck(target, Buffer.from("new period"), async (_bytes, temporaryPath) => {
        held = temporaryPath;
        expect(existsSync(temporaryPath)).toBe(true);
      });
      expect(Buffer.from(placed).toString()).toBe("new period");
      expect(await Bun.file(target).text()).toBe("new period");
      expect(existsSync(held)).toBe(false);
    });
  });
});

// A seeded generator keeps the random shapes the same on every run.
function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Spec =
  | { kind: "string" | "int" | "float" | "bool"; nullable: boolean }
  | { kind: "list"; item: Spec; nullable: boolean }
  | { kind: "struct"; fields: [string, Spec][]; nullable: boolean };
const STRINGS = ["", "plain", "Caf\u00e9", "\u6771\u4eac", "\ud83d\ude00 emoji", "say \"hi\"", "back\\slash", "\u0007bell", "\u007fdel", "line\u2028sep", "tab\there", "x".repeat(700)];
const INTS = [0, 1, -1, 42, 2 ** 31, -(2 ** 31) - 1, 2 ** 53 - 1, -(2 ** 53 - 1)];
const FLOATS = [0, -0, 0.1 + 0.2, 1e-7, 1e21, 1e300, 5e-324, -123456789.123456789, Math.PI, 1.5, 100];
function randomSpec(random: () => number, depth: number): Spec {
  const nullable = random() < 0.3;
  const roll = random();
  if (depth < 3 && roll < 0.2) return { kind: "list", item: randomSpec(random, depth + 1), nullable };
  if (depth < 3 && roll < 0.35) {
    const count = 1 + Math.floor(random() * 3);
    return { kind: "struct", fields: Array.from({ length: count }, (_, index) => [`f${index}`, randomSpec(random, depth + 1)] as [string, Spec]), nullable };
  }
  return { kind: (["string", "int", "float", "bool"] as const)[Math.floor(random() * 4)]!, nullable };
}
function zodOf(spec: Spec): z.ZodType {
  let base: z.ZodType;
  if (spec.kind === "list") base = z.array(zodOf(spec.item));
  else if (spec.kind === "struct") base = z.strictObject(Object.fromEntries(spec.fields.map(([name, field]) => [name, zodOf(field)])));
  else base = spec.kind === "string" ? z.string() : spec.kind === "int" ? z.int() : spec.kind === "float" ? z.number().finite() : z.boolean();
  return spec.nullable ? base.nullable() : base;
}
function valueOf(spec: Spec, random: () => number): unknown {
  if (spec.nullable && random() < 0.25) return null;
  const pick = <T>(pool: readonly T[]) => pool[Math.floor(random() * pool.length)]!;
  switch (spec.kind) {
    case "string": return pick(STRINGS);
    case "int": return pick(INTS);
    case "float": return pick(FLOATS);
    case "bool": return random() < 0.5;
    case "list": return Array.from({ length: Math.floor(random() * 4) }, () => valueOf({ ...spec.item }, random));
    case "struct": return Object.fromEntries(spec.fields.map(([name, field]) => [name, valueOf(field, random)]));
  }
}

describe("incremental digest over random shapes", () => {
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    test(`shape ${seed}: the written digest is digestRows over the concatenated rows and the file reads back as the same rows`, async () => {
      const random = mulberry32(seed * 7919);
      const columnCount = 1 + Math.floor(random() * 5);
      const specs = Array.from({ length: columnCount }, () => randomSpec(random, 0));
      const schema = z.strictObject({
        date: DateStampSchema,
        ...Object.fromEntries(specs.map((spec, index) => [`c${index}`, zodOf(spec)])),
      });
      const contract = { schema, schemaVersion: "2026-12-21" };
      const columns = appendIdentityColumns(describeObjectSchema(schema).fields);
      const chunkCount = 1 + Math.floor(random() * 4);
      const chunks = Array.from({ length: chunkCount }, (_, index) => {
        const month = `2026-${String(index + 1).padStart(2, "0")}`;
        const rows = Array.from({ length: Math.floor(random() * 30) }, (_, rowIndex) => {
          const date = `${month}-${String(1 + (rowIndex % 28)).padStart(2, "0")}`;
          return {
            identity: identityFor(date),
            row: schema.parse({ date, ...Object.fromEntries(specs.map((spec, column) => [`c${column}`, valueOf(spec, random)])) }) as object,
          };
        });
        return { label: month, rows };
      });
      await withRoot(async root => {
        const written = await writeCompactLedgerFile({
          ledger: LEDGER, registryEntry: REGISTRY_ENTRY, ledgerSettings: SETTINGS, outputRoot: root, period: YEAR,
          writerContext: COMPACTION, rowContract: contract, chunks, nowMs: PINNED_MS,
        });
        const nonEmpty = chunks.filter(chunk => chunk.rows.length > 0);
        expect(written.rowGroups).toBe(nonEmpty.length);
        const stored = chunks.flatMap(chunk => chunk.rows.map(row => buildStoredCompactRow(row, schema, LEDGER, YEAR)));
        expect(written.file.content_sha256).toBe(digestRows(stored, columns));
        const read = await readLedgerParquet(join(root, ...written.file.path.split("/")), LEDGER, contract);
        expect(read.rows.map(row => row.row as object)).toEqual(chunks.flatMap(chunk => chunk.rows.map(row => row.row)));
        expect(read.envelope.content_sha256).toBe(written.file.content_sha256);
      });
    });
  }
});
