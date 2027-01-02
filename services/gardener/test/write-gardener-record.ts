/** Which real record files do the collection tests plant: rows the real ledger writer filed under a checkout, one file a call? */
import { join } from "node:path";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import {
  CollectionPruneRowContract, CollectionPruneRowSchema, HOST_HARDWARE_VERSION, HostHardwareRowContract, HostHardwareRowSchema,
} from "@idhazh/common-contracts";
import type { CollectionPruneRow } from "@idhazh/common-contracts";
import { createUnitId, hostFingerprintAdmission, persistLedger, readStoredLedgerFile, serializeCompactIndex } from "@idhazh/ledger-file-writer";
import type { LedgerRegistration, LedgerSettings } from "@idhazh/ledger-file-writer";
import { z } from "zod";
import { addUtcDays } from "../src/name-utc-periods";

const REGISTRATION: LedgerRegistration = { name: "gardener", family: "gardener", grain: "raw-and-compact", lifecycle_status: "active", prefix: ["gardener"] };
const HOST_REGISTRATION: LedgerRegistration = {
  name: "host-fingerprint", family: "host-fingerprint", grain: "raw-and-compact", lifecycle_status: "active", prefix: ["host-fingerprint"],
};
const SETTINGS: LedgerSettings = { format: "parquet", compression_raw: "snappy", compression_compact: "snappy" };
const GIT_SHA = "b".repeat(40);

/** The cells of a row whose pass failed before its walk began, so it carries no mark. */
export const NO_MARK = {
  handled_through: null, stopped_because: "failed", fault: "raised", resume_from: null, candidates_seen: 0, selected: 0, deleted: 0,
} as const;

export type RecordCells = Readonly<Record<string, unknown>>;

/** One task's row of a wake, the way a dry walk of a collection ends at its ceiling, with these cells changed. */
export function buildRecordRow(on: string, cells: RecordCells = {}, run = 1): CollectionPruneRow {
  return CollectionPruneRowSchema.parse({
    version: "2026-10-09", date: on, task: "workflow-artifacts", run_id: `${on}-${run}`, attempt: 1, job: "run-tasks", shard: 0,
    since: null, until: addUtcDays(on, -90), max_deletes_per_run: 50, dry_run: true, candidates_seen: 121, selected: 121, deleted: 50,
    bytes_freed: 0, stopped_because: "ceiling", fault: null, recovered: [], resume_from: "32869125768", handled_through: addUtcDays(on, -100),
    duration_ms: 6120, work_ended_at: `${on}T00:46:31Z`, cone_bytes: 0, downloaded_bytes: 352914,
    fold_dry_run: null, folded_days: null, folded_files: null, folded_months: null, ...cells,
  });
}

function writerOf(row: Pick<CollectionPruneRow, "run_id" | "attempt" | "job" | "shard">) {
  return {
    run_id: row.run_id, attempt: row.attempt, job: row.job, pipeline_name: null, task_name: null, shard: row.shard,
    producer: "gardener.runner", git_sha: GIT_SHA,
  } as const;
}

/**
 * File one row as the runner files a shard's record: one raw file, under `<root>/state/raw/gardener/`, or under
 * `<root>/state/raw/<trial>/gardener/` for a trial root's `trial` segments. `run` is the number after the day in the
 * run's id, and `writtenAtMs` pins the instant the file says it was written at. Returns its repository-relative path.
 */
export async function fileRecord(
  root: string, on: string, cells: RecordCells = {}, options: { run?: number; writtenAtMs?: number; trial?: string } = {},
): Promise<string> {
  const row = buildRecordRow(on, cells, options.run ?? 1);
  const registryEntry = options.trial === undefined ? REGISTRATION
    : { ...REGISTRATION, prefix: [...options.trial.split("/"), ...REGISTRATION.prefix] };
  const result = await persistLedger({
    ledger: "gardener", rowContract: CollectionPruneRowContract, outputRoot: join(root, "state"), registryEntry,
    ledgerSettings: SETTINGS, writerContext: writerOf(row), period: { tier: "raw", covers: on }, rows: [row],
    ...(options.writtenAtMs === undefined ? {} : { writtenAtMs: options.writtenAtMs }),
  });
  const [file] = result.files;
  if (result.status !== "written" || file === undefined) throw new Error("the record was not written");
  return `state/${file.path}`;
}

// The row layout files held before `stored_bytes`, under the stamp that wrote them.
const BEFORE_STORED_BYTES = {
  schema: z.strictObject(CollectionPruneRowSchema.shape).omit({ stored_bytes: true }), schemaVersion: "2026-10-09",
} as const;

/** File one row as it was filed before `stored_bytes` existed: without that column, under the stamp of that time. */
export async function fileRecordBeforeStoredBytes(root: string, on: string): Promise<string> {
  const { stored_bytes: _absent, ...row } = buildRecordRow(on, { version: BEFORE_STORED_BYTES.schemaVersion });
  const result = await persistLedger({
    ledger: "gardener", rowContract: BEFORE_STORED_BYTES, outputRoot: join(root, "state"), registryEntry: REGISTRATION,
    ledgerSettings: SETTINGS, writerContext: writerOf(row), period: { tier: "raw", covers: on }, rows: [row],
  });
  const [file] = result.files;
  if (result.status !== "written" || file === undefined) throw new Error("the older record was not written");
  return `state/${file.path}`;
}

/** One hardware capture on `on`, filed as the host capture files it: one raw file of the host ledger, which keeps unreadable members. */
export async function fileHostCapture(root: string, on: string): Promise<string> {
  const writer = {
    run_id: `${on}-1`, attempt: 1, job: null, pipeline_name: "digest", task_name: "work", shard: 0, producer: "host.capture", git_sha: GIT_SHA,
  } as const;
  const row = HostHardwareRowSchema.parse({
    version: HOST_HARDWARE_VERSION, date: on, run_id: writer.run_id, job: null, pipeline_name: "digest", task_name: "work", shard: 0,
    cpu_logical_processors: 4,
  });
  const result = await persistLedger({
    ledger: "host-fingerprint", rowContract: HostHardwareRowContract, outputRoot: join(root, "state"), registryEntry: HOST_REGISTRATION,
    ledgerSettings: SETTINGS, writerContext: writer, period: { tier: "raw", covers: on }, rows: [row],
  });
  const [file] = result.files;
  if (result.status !== "written" || file === undefined) throw new Error("the capture was not written");
  return `state/${file.path}`;
}

/** A host year's own file, which no index names, holding the one capture filed on `on`. Returns its repository-relative path. */
export async function fileHostYear(root: string, on: string): Promise<string> {
  const capture = await fileHostCapture(root, on);
  const held = await readStoredLedgerFile({
    root: join(root, "state"), path: capture.slice("state/".length), registration: HOST_REGISTRATION, admission: hostFingerprintAdmission,
  });
  const result = await persistLedger({
    ledger: "host-fingerprint", rowContract: HostHardwareRowContract, outputRoot: join(root, "state"), registryEntry: HOST_REGISTRATION,
    ledgerSettings: SETTINGS, writerContext: COMPACTION_WRITER, period: { tier: "compact", period: "yearly", covers: on.slice(0, 4), builtFrom: 1 },
    rows: held.rows,
  });
  const [file] = result.files;
  if (result.status !== "written" || file === undefined) throw new Error("the year was not packed");
  await rm(join(root, ...capture.split("/")));
  return `state/${file.path}`;
}

/** The identity cells the writer stamps beside a row, for a row a test packs itself. */
function storedOf(row: CollectionPruneRow) {
  const writer = writerOf(row);
  return {
    identity: {
      ledger: "gardener", covers: row.date, run_id: writer.run_id, attempt: writer.attempt, job: writer.job, pipeline_name: null, task_name: null,
      shard: writer.shard,
      unit_id: createUnitId({
        ledger: "gardener", covers: row.date, runId: writer.run_id, job: writer.job, pipelineName: null, taskName: null, shard: writer.shard,
        producer: writer.producer,
      }),
    },
    row,
  } as const;
}

export type PackedPeriod = Readonly<{ period: "daily" | "monthly" | "yearly"; covers: string; rows: readonly CollectionPruneRow[] }>;

// The writer a compaction files under: one run of the gardener's own job, as the compaction names itself.
const COMPACTION_WRITER = {
  run_id: "2026-10-04-1", attempt: 1, job: "run-tasks", pipeline_name: null, task_name: null, shard: 0, producer: "gardener.compaction", git_sha: GIT_SHA,
} as const;

/** Pack rows into one compact file the way a compaction does, and write the period's index beside it. Returns the file's repository-relative path. */
export async function packRecord(root: string, packed: PackedPeriod): Promise<string> {
  const result = await persistLedger({
    ledger: "gardener", rowContract: CollectionPruneRowContract, outputRoot: join(root, "state"), registryEntry: REGISTRATION,
    ledgerSettings: SETTINGS, writerContext: COMPACTION_WRITER,
    period: { tier: "compact", period: packed.period, covers: packed.covers, builtFrom: packed.rows.length },
    rows: packed.rows.map(row => storedOf(row)),
  });
  const [file] = result.files;
  if (result.status !== "written" || file === undefined) throw new Error("the period was not packed");
  const path = `state/${file.path}`;
  await writeIndex(root, packed.period, [{ covers: packed.covers, rows: file.row_count, bytes: (await stat(join(root, ...path.split("/")))).size, state: "packed" }]);
  return path;
}

type IndexEntry = Readonly<{ covers: string; rows: number; bytes: number; state: "packed"; lost_days?: string[]; set_aside?: number }>;

/** One period's compact index, with these packed entries and these periods recorded as empty. */
export async function writeIndex(
  root: string, period: "daily" | "monthly" | "yearly", entries: readonly IndexEntry[], empty: readonly string[] = [],
  ledger: "gardener" | "host-fingerprint" = "gardener",
): Promise<string> {
  const path = `state/compact/${ledger}/index/${period}.json`;
  await mkdir(join(root, "state", "compact", ledger, "index"), { recursive: true });
  await writeFile(join(root, ...path.split("/")), serializeCompactIndex({
    version: "2026-11-25", ledger, period, entries: [...entries],
    coverage: empty.map(covers => ({ covers, state: "empty" as const })), expired_through: null,
  }));
  return path;
}
