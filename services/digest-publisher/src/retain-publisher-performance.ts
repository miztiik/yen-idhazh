/** Retain only verified recorder files and build their independently scoped append batch. */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { VerifiedDeliveryBatch } from "@idhazh/data-delivery";
import { retainVerifiedLedgerFile, writeAtomically } from "@idhazh/ledger-file-writer";
import type { PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import { verifyTaskPerformanceReceipt } from "@idhazh/task-performance/api";
import type { RecordTaskPerformanceRequestSchema, RecordTaskPerformanceResponseSchema } from "@idhazh/task-performance/api";
import type { z } from "zod";

type RecordedFile = VerifiedDeliveryBatch["files"][number];
type Request = z.output<typeof RecordTaskPerformanceRequestSchema>;
type Response = z.output<typeof RecordTaskPerformanceResponseSchema>;
type Family = "host-fingerprint" | "task-performance";

export function publisherPerformancePrefix(family: Family, date: string): string {
  return `state/raw/${family}/${date.replaceAll("-", "/")}`;
}

export async function retainPerformanceReceipt(input: {
  sourceRoot: string;
  evidenceRoot: string;
  family: Family;
  date: string;
  receipt: PersistedLedgerFile;
  verify: (retainedRoot: string) => Promise<unknown>;
}): Promise<RecordedFile> {
  const { sourceRoot, evidenceRoot, receipt, family, date } = input;
  const target_path = `state/${receipt.path}`;
  if (
    receipt.covers !== date || receipt.row_count !== 1
    || target_path !== `${publisherPerformancePrefix(family, date)}/${receipt.file_id}.parquet`
  ) throw new Error("Publisher measurement is outside its declared raw ledger day");
  const saved = await retainVerifiedLedgerFile({
    stateRoot: sourceRoot, outputRoot: evidenceRoot, receipt, verify: input.verify,
  });
  return { source_path: saved.source_path, target_path, sha256: saved.file_sha256 };
}

export async function retainTaskPerformance(input: {
  sourceRoot: string;
  evidenceRoot: string;
  registryPath: string;
  request: Request;
  response: Response;
}): Promise<RecordedFile | null> {
  const { request, response } = input;
  let retained: RecordedFile | null = null;
  if (response.status === "written") {
    const { date, writer, measurement } = request;
    const { version: _version, ...row } = response.row;
    if (!isDeepStrictEqual(row, {
      date, run_id: writer.run_id, pipeline_name: writer.pipeline_name, task_name: writer.task_name,
      shard: writer.shard, ...measurement,
    })) throw new Error("Task Performance response does not match the submitted observation");
    const receipt = response.files[0];
    retained = await retainPerformanceReceipt({
      ...input, family: "task-performance", date, receipt,
      verify: outputRoot => verifyTaskPerformanceReceipt({
        outputRoot, registryPath: input.registryPath, writer, row: response.row, receipt,
      }),
    });
  }
  await mkdir(input.evidenceRoot, { recursive: true });
  await writeAtomically(join(input.evidenceRoot, `${request.writer.task_name}.json`),
    Buffer.from(JSON.stringify(response)));
  return retained;
}
