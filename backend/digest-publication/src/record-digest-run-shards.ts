/** Which manifest counts need a new immutable run-shards ledger file? */
import {
  DateStampSchema, FileEnvelopeSchema, PositiveCountSchema, RunIdSchema,
} from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";
import { createFileId, createUnitId, persistLedger } from "@idhazh/ledger-file-writer";
import type { LedgerRegistration, LedgerSettings, ReadLedgerFile } from "@idhazh/ledger-file-writer";
import { z } from "zod";
import type { RunManifest } from "../../../packages/common-contracts/src/schemas/digest-run-manifest.schema";

const version = "2026-10-11";
const ledger = "run-shards";
const StoredRunShards = z.strictObject({
  version: z.literal(version),
  date: DateStampSchema,
  run_id: RunIdSchema,
  shards: PositiveCountSchema.nullable(),
  written_at_ms: FileEnvelopeSchema.shape.written_at_ms,
  file_id: FileEnvelopeSchema.shape.file_id,
});
type RunShardsRow = z.infer<typeof StoredRunShards>;
export const runShardsContract = { schema: StoredRunShards, schemaVersion: version };

function isLater(row: RunShardsRow, previous: RunShardsRow): boolean {
  if ((row.shards === null) !== (previous.shards === null)) return row.shards !== null;
  return row.written_at_ms > previous.written_at_ms
    || row.written_at_ms === previous.written_at_ms && row.file_id > previous.file_id;
}

export async function recordDigestRunShards(input: {
  manifest: RunManifest;
  previousFiles: readonly ReadLedgerFile<RunShardsRow>[];
  writer: WriterIdentity;
  registration: LedgerRegistration;
  settings: LedgerSettings;
  stateRoot: string;
}) {
  const { manifest, writer } = input;
  const prior = new Map<string, RunShardsRow>();
  for (const file of input.previousFiles) {
    for (const { identity, row } of file.rows) {
      if (row.date !== identity.covers) throw new Error("Run-shards row names another day");
      if (row.date !== manifest.date) continue;
      if (file.envelope.tier === "raw"
        && (row.written_at_ms !== file.envelope.written_at_ms || row.file_id !== file.envelope.file_id)) {
        throw new Error("Run-shards row differs from its original filing provenance");
      }
      const current = prior.get(row.run_id);
      if (current === undefined || isLater(row, current)) prior.set(row.run_id, row);
    }
  }
  const changed = manifest.runs.filter(run => {
    const current = prior.get(run.run_id);
    return current === undefined || run.shards !== null && run.shards !== current.shards;
  });
  if (changed.length === 0) return { files: [] };
  const writtenAtMs = Date.now();
  const unit = createUnitId({
    ledger, covers: manifest.date, runId: writer.run_id, job: writer.job,
    pipelineName: writer.pipeline_name, taskName: writer.task_name, shard: writer.shard, producer: writer.producer,
  });
  const fileId = createFileId({ unit, attempt: writer.attempt, writtenAtMs });
  const rows: RunShardsRow[] = changed.map(run => ({
    version, date: manifest.date, run_id: run.run_id, shards: run.shards,
    written_at_ms: writtenAtMs, file_id: fileId,
  }));
  const result = await persistLedger({
    ledger, rowContract: runShardsContract, outputRoot: input.stateRoot, writerContext: writer,
    registryEntry: input.registration, ledgerSettings: input.settings, writtenAtMs,
    period: { tier: "raw", covers: manifest.date }, rows,
  });
  if (result.status === "skipped") return result;
  if (result.status !== "written" || result.files.length !== 1 || result.files[0]?.file_id !== fileId) {
    throw new Error("Run-shards writer did not return its original filing identity");
  }
  return result;
}
