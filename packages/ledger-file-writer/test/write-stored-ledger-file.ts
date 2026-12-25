/** Writes one hand-made ledger Parquet file in any column layout, with a footer envelope and digest that agree with its rows. */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Table } from "apache-arrow";
import type { WriterIdentity } from "@idhazh/common-contracts";
import type { LedgerRegistration } from "../src/ledger-types";
import { buildArrowTable } from "../src/parquet/arrow-builder";
import type { ArrowColumn } from "../src/parquet/arrow-builder";
import { buildEnvelopeMetadata } from "../src/parquet/envelope-footer";
import { digestRows } from "../src/parquet/row-digest";
import { serializeGroupedParquet } from "../src/parquet/serialize-grouped-parquet";
import { serializeParquet } from "../src/parquet/wasm-serializer";
import { createFileId } from "../src/uuid/file-id";
import { createUnitId } from "../src/uuid/unit-id";

export const WRITER: WriterIdentity = {
  run_id: "2026-10-21-10", attempt: 1, job: "plan", pipeline_name: null, task_name: null, shard: 0,
  producer: "tests.stored-reader", git_sha: "a".repeat(40),
};

export function registrationOf(name: string, prefix: readonly string[] = [name]): LedgerRegistration {
  return { name, family: prefix[0]!, grain: "raw-and-compact", lifecycle_status: "active", prefix };
}

export function unitOf(registration: LedgerRegistration, covers: string, writer: WriterIdentity = WRITER): string {
  return createUnitId({
    ledger: registration.name, covers, runId: writer.run_id, job: writer.job, pipelineName: writer.pipeline_name,
    taskName: writer.task_name, shard: writer.shard, producer: writer.producer,
  });
}

/** The identity cells a stored row carries beside its contract's own, as the writer stamps them. */
export function identityCellsOf(registration: LedgerRegistration, covers: string, writer: WriterIdentity = WRITER) {
  return {
    ledger: registration.name, covers, run_id: writer.run_id, attempt: writer.attempt, job: writer.job,
    pipeline_name: writer.pipeline_name, task_name: writer.task_name, shard: writer.shard,
    unit_id: unitOf(registration, covers, writer),
  };
}

export type StoredFileInput = Readonly<{
  root: string;
  registration: LedgerRegistration;
  covers: string;
  /** Null writes a raw file. */
  period?: "daily" | "monthly" | "yearly" | null;
  rowSchemaVersion: string;
  columns: readonly ArrowColumn[];
  /** Whole stored rows: identity cells beside the contract's own. */
  rows: readonly Record<string, unknown>[];
  writer?: WriterIdentity;
  /** Changes the footer after it was built, to write a file whose envelope lies. */
  alterFooter?: (footer: Map<string, string>) => void;
  /** Changes the cells after the footer digest was taken, to write a file whose rows lie. */
  alterTable?: (table: Table) => Table;
  /** How many rows each row group takes, in order; omitted writes one group. */
  groupRows?: readonly number[];
}>;

export async function writeStoredFile(input: StoredFileInput) {
  const { registration, covers, rowSchemaVersion, columns, rows } = input;
  const writer = input.writer ?? WRITER;
  const period = input.period ?? null;
  const writtenAtMs = 1_790_000_000_000;
  const unitId = unitOf(registration, covers, writer);
  const fileId = createFileId({ unit: unitId, attempt: writer.attempt, writtenAtMs });
  const footer = buildEnvelopeMetadata({
    rowSchemaVersion, tier: period === null ? "raw" : "compact", ledger: registration.name, covers, period,
    writtenAtMs, identity: writer, unitId, fileId, contentSha256: digestRows(rows, columns),
    writerVersion: "recorded-fixture", compression: "snappy", builtFrom: period === null ? null : rows.length,
  });
  input.alterFooter?.(footer);
  const [year, month, day] = covers.split("-");
  const location = period === null ? [year!, month!, day!, `${fileId}.parquet`]
    : period === "daily" ? ["daily", year!, month!, `${day}.parquet`]
    : period === "monthly" ? ["monthly", year!, `${month}.parquet`] : ["yearly", covers, `${covers}.parquet`];
  const path = [period === null ? "raw" : "compact", ...registration.prefix, ...location].join("/");
  const built = buildArrowTable(columns, rows);
  const table = input.alterTable?.(built) ?? built;
  let data: Uint8Array;
  if (input.groupRows === undefined) {
    data = (await serializeParquet(table, footer, "snappy")).data;
  } else {
    let start = 0;
    const batches = input.groupRows.flatMap(count => table.slice(start, (start += count)).batches);
    data = await serializeGroupedParquet(table.schema, batches, footer, "snappy");
  }
  await mkdir(dirname(join(input.root, path)), { recursive: true });
  await writeFile(join(input.root, path), data);
  return { path, fileId, unitId };
}
