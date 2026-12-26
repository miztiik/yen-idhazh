/** Does the native recorder keep numeric counts while filing real corrections and new unknowns? */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import {
  RUN_SHARDS_ROW_VERSION, WriterIdentitySchema, runShardsContract,
} from "@idhazh/common-contracts";
import type { RunShardsRow, WriterIdentity } from "@idhazh/common-contracts";
import {
  createFileId, createUnitId, persistLedger, readLedgerParquet, recordDigestRunShards,
} from "@idhazh/ledger-file-writer";
import type {
  LedgerRegistration, LedgerSettings, PersistedLedgerFile,
} from "@idhazh/ledger-file-writer";

const DAY = "2026-10-11";
const REGISTRATION: LedgerRegistration = {
  name: "run-shards", family: "run-shards", grain: "raw-and-compact",
  lifecycle_status: "active", prefix: ["run-shards"],
};
const SETTINGS: LedgerSettings = {
  format: "parquet", compression_raw: "snappy", compression_compact: "snappy",
};

function writer(input: Partial<WriterIdentity> & Pick<WriterIdentity, "run_id" | "producer">): WriterIdentity {
  return WriterIdentitySchema.parse({
    attempt: 1, job: "assemble", pipeline_name: null, task_name: null, shard: 0,
    git_sha: "0".repeat(40), ...input,
  });
}

function filingRows(
  identity: WriterIdentity,
  writtenAtMs: number,
  counts: readonly [RunShardsRow["run_id"], RunShardsRow["shards"]][],
): RunShardsRow[] {
  const unitId = createUnitId({
    ledger: "run-shards", covers: DAY, runId: identity.run_id, job: identity.job,
    pipelineName: identity.pipeline_name, taskName: identity.task_name,
    shard: identity.shard, producer: identity.producer,
  });
  const fileId = createFileId({ unit: unitId, attempt: identity.attempt, writtenAtMs });
  return counts.map(([run_id, shards]) => ({
    version: RUN_SHARDS_ROW_VERSION, date: DAY, run_id, shards,
    written_at_ms: writtenAtMs, file_id: fileId,
  }));
}

function onlyWrittenPath(
  root: string, result: Readonly<{ files: readonly PersistedLedgerFile[] }>,
): string {
  if (result.files.length !== 1) {
    throw new Error("expected one run-shards file");
  }
  return join(root, ...result.files[0]!.path.split("/"));
}

test("recovers numeric history, writes corrections and new unknowns, then becomes a no-op", async () => {
  const root = await mkdtemp(join(tmpdir(), "run-shards-recorder-"));
  try {
    const historyRoot = join(root, "history");
    const numericWriter = writer({
      run_id: `${DAY}-8`, producer: "tests.fixture.numeric",
    });
    const numericAt = 1_766_275_200_000;
    const numeric = await persistLedger<RunShardsRow>({
      ledger: "run-shards", rowContract: runShardsContract, outputRoot: historyRoot,
      writerContext: numericWriter, registryEntry: REGISTRATION, ledgerSettings: SETTINGS,
      writtenAtMs: numericAt, period: { tier: "raw", covers: DAY },
      rows: filingRows(numericWriter, numericAt, [
        [`${DAY}-1`, 4], [`${DAY}-2`, 2], [`${DAY}-4`, 7],
      ]),
    });
    const numericFile = await readLedgerParquet(
      onlyWrittenPath(historyRoot, numeric), "run-shards", runShardsContract,
    );

    const compactWriter = writer({
      run_id: `${DAY}-9`, producer: "gardener.tasks.compaction", job: "run-tasks",
    });
    const compact = await persistLedger<RunShardsRow>({
      ledger: "run-shards", rowContract: runShardsContract, outputRoot: historyRoot,
      writerContext: compactWriter, registryEntry: REGISTRATION, ledgerSettings: SETTINGS,
      writtenAtMs: numericAt + 1,
      period: { tier: "compact", period: "daily", covers: DAY, builtFrom: 1 },
      rows: numericFile.rows,
    });
    const compactFile = await readLedgerParquet(
      onlyWrittenPath(historyRoot, compact), "run-shards", runShardsContract,
    );

    const unknownWriter = writer({
      run_id: `${DAY}-10`, attempt: 2, producer: "tests.fixture.unknown",
    });
    const unknownAt = numericAt + 2;
    const unknown = await persistLedger<RunShardsRow>({
      ledger: "run-shards", rowContract: runShardsContract, outputRoot: historyRoot,
      writerContext: unknownWriter, registryEntry: REGISTRATION, ledgerSettings: SETTINGS,
      writtenAtMs: unknownAt, period: { tier: "raw", covers: DAY },
      rows: filingRows(unknownWriter, unknownAt, [[`${DAY}-1`, null]]),
    });
    const unknownFile = await readLedgerParquet(
      onlyWrittenPath(historyRoot, unknown), "run-shards", runShardsContract,
    );

    const outputRoot = join(root, "candidate");
    const recoveryWriter = writer({
      run_id: `${DAY}-11`, attempt: 2,
      job: "assemble", pipeline_name: "digest", task_name: "assemble",
      producer: "services.digest_publisher",
    });
    const input = {
      manifest: {
        date: DAY,
        runs: [
          { run_id: `${DAY}-1`, shards: 4 },
          { run_id: `${DAY}-2`, shards: 3 },
          { run_id: `${DAY}-3`, shards: null },
          { run_id: `${DAY}-4`, shards: null },
        ],
      },
      previousFiles: [compactFile, unknownFile],
      writer: recoveryWriter,
      registration: REGISTRATION,
      settings: SETTINGS,
      stateRoot: outputRoot,
    };
    const recorded = await recordDigestRunShards(input);
    const output = await readLedgerParquet(
      onlyWrittenPath(outputRoot, recorded), "run-shards", runShardsContract,
    );

    expect(output.envelope.identity).toEqual(recoveryWriter);
    expect(output.rows.map(({ row }) => [row.run_id, row.shards])).toEqual([
      [`${DAY}-2`, 3], [`${DAY}-3`, null],
    ]);
    expect(output.rows.every(({ row }) =>
      row.written_at_ms === output.envelope.written_at_ms
      && row.file_id === output.envelope.file_id)).toBe(true);

    const repeated = await recordDigestRunShards({
      ...input, previousFiles: [...input.previousFiles, output],
    });
    expect(repeated.files).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("files a return to the packed count while a different count is pending", async () => {
  const root = await mkdtemp(join(tmpdir(), "run-shards-pending-"));
  try {
    const at = 1_766_275_200_000;
    const common = {
      ledger: "run-shards", rowContract: runShardsContract, outputRoot: root,
      registryEntry: REGISTRATION, ledgerSettings: SETTINGS,
    } as const;
    const readBack = (result: Readonly<{ files: readonly PersistedLedgerFile[] }>) =>
      readLedgerParquet(onlyWrittenPath(root, result), "run-shards", runShardsContract);
    const filedRaw = async (run: number, shards: number, writtenAtMs: number) => {
      const identity = writer({ run_id: `${DAY}-${run}`, producer: "tests.fixture.pending" });
      return readBack(await persistLedger<RunShardsRow>({
        ...common, writerContext: identity, writtenAtMs, period: { tier: "raw", covers: DAY },
        rows: filingRows(identity, writtenAtMs, [[`${DAY}-1`, shards]]),
      }));
    };
    const first = await filedRaw(8, 1, at);
    // Packed after the pending count was filed, so only each row's own filing time orders them.
    const packed = await readBack(await persistLedger<RunShardsRow>({
      ...common, writtenAtMs: at + 2,
      writerContext: writer({ run_id: `${DAY}-9`, producer: "gardener.tasks.compaction", job: "run-tasks" }),
      period: { tier: "compact", period: "daily", covers: DAY, builtFrom: 1 },
      rows: first.rows,
    }));
    const pending = await filedRaw(10, 3, at + 1);
    const refiled = async (shards: number) => (await recordDigestRunShards({
      manifest: { date: DAY, runs: [{ run_id: `${DAY}-1`, shards }] },
      previousFiles: [packed, pending],
      writer: writer({ run_id: `${DAY}-11`, producer: "services.digest_publisher" }),
      registration: REGISTRATION, settings: SETTINGS, stateRoot: join(root, "candidate"),
    })).files.length;

    expect(await refiled(3)).toBe(0);
    expect(await refiled(1)).toBe(1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
