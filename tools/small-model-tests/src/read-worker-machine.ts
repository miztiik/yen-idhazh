/** Which machine did one digest worker run on, and how much memory did its model server hold at most? */
import { join } from "node:path";
import {
  WORK_RECEIPTS_MANIFEST_FILE, WorkReceiptsManifestSchema,
} from "@idhazh/common-contracts/schemas/work-receipts-manifest";
import { decodeParquetRows, decodeParquetTable, initializeParquetWasm } from "@idhazh/ledger-file-writer";
import { z } from "zod";
import { readJson } from "./load-test-run";

const HostRowSchema = z.object({ cpu_model: z.string().nullable() });
const TaskRowSchema = z.object({
  process_measurements: z.array(z.object({
    role: z.string(), slot: z.int(), rss_peak_sampled_kib: z.number().nullable(),
  })).nullable(),
});

export type WorkerMachine = { cpu_model: string | null; peak_memory_bytes: number | null };

/** The processor name and the model server's largest sampled resident memory, from the worker's rows. */
export function describeWorkerMachine(hostRows: readonly unknown[], taskRows: readonly unknown[]): WorkerMachine {
  const peaks = taskRows.flatMap(row => TaskRowSchema.parse(row).process_measurements ?? [])
    .filter(process => process.role === "model-server" && process.slot === 0)
    .flatMap(process => process.rss_peak_sampled_kib ?? []);
  return {
    cpu_model: hostRows.map(row => HostRowSchema.parse(row).cpu_model).find(name => name !== null) ?? null,
    peak_memory_bytes: peaks.length ? Math.max(...peaks) * 1024 : null,
  };
}

async function readRows(path: string) {
  await initializeParquetWasm();
  const refuse = (message: string, cause?: unknown) => new Error(`${path}: ${message}`, { cause });
  return decodeParquetRows(decodeParquetTable(new Uint8Array(await Bun.file(path).arrayBuffer()), refuse), refuse);
}

/** Reads the sealed receipts one worker uploaded; a worker that sealed none answers with unknowns. */
export async function readWorkerMachine(dir: string): Promise<WorkerMachine> {
  const manifestFile = join(dir, WORK_RECEIPTS_MANIFEST_FILE);
  if (!await Bun.file(manifestFile).exists()) return describeWorkerMachine([], []);
  const { files } = WorkReceiptsManifestSchema.parse(await readJson(manifestFile));
  const rows = async (scope: string) => {
    const fileId = files.find(entry => entry.scope === scope)?.file_id;
    return fileId ? readRows(join(dir, `${fileId}.parquet`)) : [];
  };
  return describeWorkerMachine(await rows("host-fingerprint"), await rows("work"));
}
