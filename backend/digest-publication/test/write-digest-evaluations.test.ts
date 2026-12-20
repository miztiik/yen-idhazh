/** Does the publisher file only measurements backed by admitted summaries? */
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DateStampSchema, WriterIdentitySchema } from "@idhazh/common-contracts";
import { EVAL_ROW_VERSION, EvalRowSchema } from "@idhazh/common-contracts/schemas/eval-row";
import { ITEM_HEALTH_ROW_VERSION, ItemHealthRowSchema } from "@idhazh/common-contracts/schemas/item-health-row";
import { readLedgerParquet } from "@idhazh/ledger-file-writer";
import { z } from "zod";
import { buildEnvelopeMetadata } from "../../../packages/ledger-file-writer/src/parquet/envelope-footer";
import { readLedgerFile } from "../../../packages/ledger-file-writer/src/read-ledger-file";
import { readDigestWorkerItems } from "../src/read-digest-worker-items";
import { readDayMetricsLedger } from "../src/read-day-metrics-ledger";
import { writeDigestEvaluations } from "../src/write-digest-evaluations";
import { writeDigestCensus } from "../src/write-digest-census";
import { DATE, RUN_ID, selectedArticle, selection, shard, workerPayloads } from "./read-worker-fixtures";

test("files admitted measurements and preserves the ledger's paused response", async () => {
  const scored = selectedArticle(1);
  const unscored = selectedArticle(2);
  const missing = selectedArticle(3);
  const admission = readDigestWorkerItems({
    selection: selection([scored, unscored, missing]),
    dispatchCount: 1,
    accountingDate: DATE,
    completedShards: [shard(0, [
      ...workerPayloads(scored, { evaluation: 0.8 }),
      ...workerPayloads(unscored),
    ])],
  });

  {
    const writer = WriterIdentitySchema.parse({
      run_id: `${DATE}-9`, attempt: 1, job: "assemble", shard: 0,
      pipeline_name: "digest", task_name: "assemble",
      producer: "tests.publisher", git_sha: "a".repeat(40),
    });
    const outputRoot = await mkdtemp(join(tmpdir(), "digest-evaluation-"));
    try {
      const result = await writeDigestEvaluations({
        admission, writer, outputRoot,
        registration: {
          name: "summary-quality-evals", family: "summary-quality-evals",
          grain: "raw-and-compact", lifecycle_status: "active", prefix: ["summary-quality-evals"],
        },
        settings: { format: "parquet", compression_raw: "snappy", compression_compact: "snappy" },
      });
      expect(result.status).toBe("written");
      if (result.status !== "written") throw new Error("expected a written ledger");
      expect(result.files).toHaveLength(1);
      const file = result.files[0]!;
      const persisted = await readLedgerParquet(
        join(outputRoot, ...file.path.split("/")),
        "summary-quality-evals",
        { schema: EvalRowSchema, schemaVersion: EVAL_ROW_VERSION },
      );
      expect(persisted.envelope.identity).toEqual(writer);
      expect(persisted.rows.map(entry => entry.row.item_id)).toEqual([scored.item_id]);
      expect(persisted.rows[0]!.row.hhem).toBe(0.8);
      expect(persisted.rows[0]!.row.run_id).toBe(RUN_ID);
      expect(persisted.rows[0]!.identity.run_id).toBe(RUN_ID);

      const jsonPath = join(outputRoot, ...file.path.replace(/\.parquet$/, ".json").split("/"));
      const envelope = persisted.envelope;
      const jsonRow = { ...persisted.rows[0]!.identity, ...persisted.rows[0]!.row };
      async function writeJson(row: typeof jsonRow) {
        const contents = `${JSON.stringify(row)}\n`;
        const metadata = buildEnvelopeMetadata({
          rowSchemaVersion: envelope.row_schema_version, tier: envelope.tier,
          ledger: envelope.ledger, covers: envelope.covers, period: envelope.period,
          writtenAtMs: envelope.written_at_ms, identity: envelope.identity, unitId: envelope.unit_id,
          fileId: envelope.file_id, contentSha256: createHash("sha256").update(contents).digest("hex"),
          writerVersion: envelope.writer_version, compression: envelope.compression, builtFrom: envelope.built_from,
        });
        metadata.set("writer", "idhazh.ledger.json_lines");
        metadata.set("compression", "none");
        await writeFile(jsonPath, `${JSON.stringify(Object.fromEntries(metadata))}\n${contents}`);
      }
      await writeJson(jsonRow);
      const jsonRead = await readLedgerFile(jsonPath, "summary-quality-evals",
        { schema: EvalRowSchema, schemaVersion: EVAL_ROW_VERSION });
      expect(jsonRead.rows[0]!.row.run_id).toBe(RUN_ID);
      const projectJson = () => readLedgerFile(jsonPath, "summary-quality-evals", {
        schema: z.strictObject({ date: DateStampSchema }),
        schemaVersion: EVAL_ROW_VERSION, projectedFields: ["date"],
      });
      expect((await projectJson()).rows).toEqual([{ identity: persisted.rows[0]!.identity, row: { date: DATE } }]);
      await writeJson({ ...jsonRow, attempt: writer.attempt + 1 });
      await expect(projectJson()).rejects.toHaveProperty("cause.message", "Raw JSON row identity differs from its writer envelope");

      const census = await writeDigestCensus({
        admission, outputRoot, writer,
        registration: {
          name: "item-health", family: "item-health", grain: "raw-and-compact",
          lifecycle_status: "active", prefix: ["item-health"],
        },
        settings: { format: "parquet", compression_raw: "snappy", compression_compact: "snappy" },
        extraction: { max_per_article: 50, min_chart_points: 2 },
      });
      if (census.status !== "written") throw new Error("expected a written census");
      const readCensus = await readLedgerParquet(
        join(outputRoot, ...census.files[0]!.path.split("/")),
        "item-health", { schema: ItemHealthRowSchema, schemaVersion: ITEM_HEALTH_ROW_VERSION },
      );
      expect(readCensus.envelope.identity).toEqual(writer);
      expect(readCensus.rows[0]!.row.run_id).toBe(RUN_ID);
      expect(readCensus.rows.map(entry => entry.row.item_id)).toEqual([
        scored.item_id, unscored.item_id, missing.item_id,
      ]);
      expect(readCensus.rows[0]!.row.machine_job).toBe("work");
      expect(readCensus.rows[0]!.row.span_integrity).toBe(true);
      expect(readCensus.rows[2]!.row.code).toBe("not_attempted");
      const settled = await readDayMetricsLedger({
        stateRoot: outputRoot, configRoot: join(import.meta.dir, "..", "..", "..", "config"),
        date: DATE, ledger: "item-health",
      });
      expect(settled.complete).toBe(true);
      expect(settled.rows.map(row => [row.item_id, row.run_id, row.code])).toEqual([
        [scored.item_id, RUN_ID, null], [unscored.item_id, RUN_ID, null],
        [missing.item_id, RUN_ID, "not_attempted"],
      ]);
    } finally {
      await rm(outputRoot, { recursive: true, force: true });
    }
  }
  const result = await writeDigestEvaluations({
    admission,
    writer: WriterIdentitySchema.parse({
      run_id: `${DATE}-9`, attempt: 1, job: "assemble", shard: 0,
      pipeline_name: "digest", task_name: "assemble",
      producer: "tests.publisher", git_sha: "a".repeat(40),
    }),
    outputRoot: ".",
    registration: {
      name: "summary-quality-evals", family: "summary-quality-evals",
      grain: "raw-and-compact", lifecycle_status: "paused", prefix: ["summary-quality-evals"],
    },
    settings: { format: "parquet", compression_raw: "snappy", compression_compact: "snappy" },
  });
  expect(result.status).toBe("skipped");
  if (result.status !== "skipped") throw new Error("expected a skipped ledger write");
  expect(result.warning.row_count).toBe(1);
});
