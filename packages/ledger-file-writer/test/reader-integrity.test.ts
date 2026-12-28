/** Can a public-package consumer reproduce a real file's canonical row commitment? */
import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tableFromIPC } from "apache-arrow";
import initialize, { readMetadata, readParquet } from "parquet-wasm/esm";
import {
  WriterIdentitySchema,
  RowIdentitySchema,
  PLANNER_ENVELOPE_VERSION,
  deriveUrlKey,
} from "@idhazh/common-contracts";
import { z } from "zod";
import {
  appendIdentityColumns, createUnitId, describeObjectSchema, digestRows, persistLedger, readPlannerParquet,
} from "@idhazh/ledger-file-writer";
import { plannerRecordings } from "./planner-recordings";
import { serializeParquet } from "../src/parquet/wasm-serializer";
import { buildIdentityCells, rawRowMatchesWriter } from "../src/row-identity";

function normalizeValue(value: unknown): unknown {
  if (typeof value === "bigint") return Number(value);
  if (Array.isArray(value)) return value.map(normalizeValue);
  if (typeof value !== "object" || value === null) return value;
  if ("toJSON" in value && typeof value.toJSON === "function") return normalizeValue(value.toJSON());
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, normalizeValue(child)]));
}

test("source-run precedence does not relax ranked writer identity", () => {
  const writer = WriterIdentitySchema.parse({
    run_id: "2026-10-21-10", attempt: 1, job: "assemble", shard: 0,
    pipeline_name: "digest", task_name: "assemble", producer: "tests.integrity",
    git_sha: "a".repeat(40),
  });
  const unitId = createUnitId({
    ledger: "summary-quality-evals", covers: "2026-10-21", runId: writer.run_id,
    job: writer.job, pipelineName: writer.pipeline_name, taskName: writer.task_name,
    shard: writer.shard, producer: writer.producer,
  });
  const identity = RowIdentitySchema.parse({
    ...buildIdentityCells("summary-quality-evals", "2026-10-21", writer, unitId),
    run_id: "2026-10-21-9",
  });
  expect(rawRowMatchesWriter(identity, writer, unitId)).toBe(true);
  expect(rawRowMatchesWriter({ ...identity, attempt: 2 }, writer, unitId)).toBe(false);
  expect(rawRowMatchesWriter({ ...identity, ledger: "published" }, writer, unitId)).toBe(false);
});

test("the writer refuses a raw row its readers would refuse, and keeps the source-run exemption", async () => {
  const root = await mkdtemp(join(process.cwd(), ".tmp_ledger-writer-refusal-"));
  try {
    const write = (ledger: "published" | "item-health", cells: object) => persistLedger({
      ledger, outputRoot: root, rows: [{ date: "2026-10-21", ...cells }], period: { tier: "raw", covers: "2026-10-21" },
      rowContract: { schema: z.looseObject({ date: z.string() }), schemaVersion: "2026-10-20" },
      writerContext: WriterIdentitySchema.parse({
        run_id: "2026-10-21-10", attempt: 1, job: "plan", shard: 0, producer: "tests.integrity", git_sha: "a".repeat(40),
      }),
      registryEntry: { name: ledger, family: ledger, grain: "raw-and-compact", lifecycle_status: "active", prefix: [ledger] },
      ledgerSettings: { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" },
    });
    await expect(write("published", {
      ledger: "item-health", covers: "2026-10-20", run_id: "2026-10-21-9", job: "work", shard: 1,
    })).rejects.toThrow("contradicts its writer identity at ledger, covers, run_id, job, shard");
    await expect(write("published", { shard: -1 })).rejects.toThrow(
      "contradicts its writer identity at shard",
    );
    await expect(stat(join(root, "published"))).rejects.toMatchObject({ code: "ENOENT" });
    expect((await write("item-health", { run_id: "2026-10-21-9" })).status).toBe("written");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("public schema descriptors and digest verify native raw readback", async () => {
  const root = await mkdtemp(join(process.cwd(), ".tmp_ledger-reader-integrity-"));
  try {
    await initialize();
    const schema = z.strictObject({ date: z.string(), label: z.string(), score: z.number(), count: z.int() });
    const row = { date: "2026-10-21", label: "Caf\u00e9", score: 1e-7, count: 3 };
    const writerContext = WriterIdentitySchema.parse({
      run_id: "2026-10-21-10", attempt: 1, job: "plan", shard: 0,
      producer: "tests.integrity", git_sha: "a".repeat(40),
    });
    const context = {
      ledger: "feed-health", outputRoot: root, writerContext,
      rowContract: { schema, schemaVersion: "2026-10-20" },
      registryEntry: {
        name: "feed-health", family: "feed-health", grain: "raw-and-compact" as const,
        lifecycle_status: "active" as const, prefix: ["feed-health"],
      },
      ledgerSettings: { format: "parquet" as const, compression_raw: "snappy" as const, compression_compact: "zstd" as const },
    };
    const raw = await persistLedger({ ...context, period: { tier: "raw", covers: row.date }, rows: [row] });
    expect(raw.status).toBe("written");
    const file = raw.files[0]!;
    const bytes = await readFile(join(root, file.path));
    const table = tableFromIPC(readParquet(bytes).intoIPCStream());
    const record = Object.fromEntries(Object.entries(table.get(0)!.toJSON()).map(([key, cell]) =>
      [key, typeof cell === "bigint" ? Number(cell) : cell]));
    const columns = appendIdentityColumns(describeObjectSchema(schema).fields);
    const metadata = readMetadata(bytes);
    const footer = metadata.fileMetadata();
    try {
      expect(digestRows([record], columns)).toBe(footer.keyValueMetadata().get("content_sha256"));
      expect(digestRows([record], columns)).toBe(file.content_sha256);
      expect(digestRows([{ ...record, score: 2 }], columns)).not.toBe(file.content_sha256);
    } finally {
      footer.free();
      metadata.free();
    }
    expect(columns.find(column => column.name === "count")?.type.scalar).toBe("int64");
    expect(columns.find(column => column.name === "score")?.type.scalar).toBe("float64");
    for (const recording of plannerRecordings()) {
      const result = await persistLedger({
        ledger: recording.name, outputRoot: root, rowContract: recording.contract,
        registryEntry: {
          name: recording.name, family: "feed-ingest-plan", grain: "raw-and-compact",
          lifecycle_status: "active", prefix: ["feed-ingest-plan", recording.name],
        },
        ledgerSettings: context.ledgerSettings, period: { tier: "raw", covers: "2026-10-20" },
        rows: [recording.row],
      });
      expect(result.status).toBe("written");
      const actual = await readFile(join(root, result.files[0]!.path));
      const plannerColumns = describeObjectSchema(recording.contract.schema).fields;
      const decoded = tableFromIPC(readParquet(actual).intoIPCStream()).toArray()
        .map(row => normalizeValue(row) as Record<string, unknown>);
      const footerMetadata = readMetadata(actual);
      const footer = footerMetadata.fileMetadata();
      try {
        // A public-package reader uses declared row columns, not invented RowIdentity cells.
        expect(decoded).toEqual([recording.row]);
        expect(digestRows(decoded, plannerColumns)).toBe(footer.keyValueMetadata().get("content_sha256"));
        expect(footer.keyValueMetadata().has("unit_id")).toBe(false);
        expect(footer.keyValueMetadata().has("run_id")).toBe(false);
        expect(result.files[0]).not.toHaveProperty("unit_id");
        expect(() => digestRows(decoded, appendIdentityColumns(plannerColumns))).toThrow();
      } finally {
        footer.free();
        footerMetadata.free();
      }
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test("current native article files round-trip and older envelopes refuse without rewriting bytes", async () => {
  const root = await mkdtemp(join(process.cwd(), ".tmp_article-reader-"));
  try {
    await initialize();
    for (const recording of plannerRecordings().filter(row =>
      ["discovered-articles", "selected-articles", "plan-runs"].includes(row.name))) {
      {
        const canonical_url = "https://example.org/article/2";
        const row = {
          ...recording.row, ...(recording.name === "plan-runs" ? {} : { url_key: deriveUrlKey(canonical_url) }),
          ...(recording.name === "selected-articles" ? { canonical_url } : {}),
        };
        const contract = {
          ...recording.contract,
          schemaVersion: recording.contract.schemaVersion,
        };
        const result = await persistLedger({
          ledger: recording.name, outputRoot: root, rowContract: contract,
          registryEntry: {
            name: recording.name, family: "feed-ingest-plan", grain: "raw-and-compact",
            lifecycle_status: "active", prefix: ["feed-ingest-plan", recording.name],
          },
          ledgerSettings: { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" },
          period: { tier: "raw", covers: "2026-10-20" }, rows: [row],
        });
        expect(result.status).toBe("written");
        const path = join(root, result.files[0]!.path);
        const original = await readFile(path);
        expect((await readPlannerParquet(path, recording.name, recording.contract)).rows).toEqual([row]);
        const refusedStamps = [
          ...["2026-10-25", "2026-10-27", "2026-10-29"].map(version => ["envelope_version", version] as const),
          ...(recording.name === "selected-articles" ? [["schema_version", "2026-10-31"] as const] : []),
          ...(recording.name === "plan-runs" ? [["schema_version", "2026-10-26"] as const] : []),
        ];
        for (const [field, version] of refusedStamps) {
          const bytes = original;
          const metadata = readMetadata(bytes);
          const footer = metadata.fileMetadata();
          try {
            const values = new Map(footer.keyValueMetadata());
            values.set(field, version);
            const table = tableFromIPC(readParquet(bytes).intoIPCStream());
            const rewritten = await serializeParquet(table, values, "snappy");
            await writeFile(path, rewritten.data);
          } finally {
            footer.free();
            metadata.free();
          }
          const before = await readFile(path);
          await expect(readPlannerParquet(path, recording.name, recording.contract)).rejects.toThrow();
          expect(await readFile(path)).toEqual(before);
        }
        await writeFile(path, original);
        expect((await readPlannerParquet(path, recording.name, recording.contract)).envelope.version).toBe(PLANNER_ENVELOPE_VERSION);
      }
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
