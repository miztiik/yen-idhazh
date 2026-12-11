/** Which registered raw ledger files belong to this planner execution? */
import { lstat, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  DateStampSchema, HostFingerprintRowSchema, HOST_FINGERPRINT_PRODUCER,
  HOST_HARDWARE_VERSION, HostHardwareRowSchema, JobNameSchema, PlannerLedgerNameSchema, WriterIdentitySchema,
  ReadTaskPerformanceRowSchema, TaskPerformanceRawContracts,
} from "../../../packages/common-contracts/src/index";
import type { HostFingerprintRow, HostHardwareRow, StoredTaskPerformanceRow } from "../../../packages/common-contracts/src/index";
import type { LedgerRegistration, LedgerRowContract } from "../../../packages/ledger-file-writer/src/index";
import { TASK_PERFORMANCE_PRODUCER } from "@idhazh/task-performance/api";
import { readLedgerParquet } from "../src/read-ledger-history/read-parquet";
import { readPlannerParquet } from "../src/read-ledger-history/read-planner-parquet";
import { plannerContracts } from "./feed-ingest-plan-verification";
import { plannerPipeline, plannerTaskWriter } from "./workflow-plan-task";

export const ExecutionIdentitySchema = z.strictObject({
  run_id: WriterIdentitySchema.shape.run_id, attempt: WriterIdentitySchema.shape.attempt,
  git_sha: WriterIdentitySchema.shape.git_sha, job: JobNameSchema,
});
export type ExecutionIdentity = z.infer<typeof ExecutionIdentitySchema>;
const LedgerSchema = z.enum([...PlannerLedgerNameSchema.options, "host-fingerprint", "task-performance"]);
export type MetadataLedger = z.infer<typeof LedgerSchema>;
export type MetadataRegistrations = Readonly<Record<MetadataLedger, LedgerRegistration>>;
const RegistrySchema = z.object({
  families: z.array(z.object({
    name: z.string().min(1), lifecycle_status: z.enum(["active", "paused", "retired"]),
    ledgers: z.array(z.object({ name: z.string(), grain: z.string(), prefix: z.array(z.string()).nullable() })),
  })),
});

// Private decoder for the original planner receipt and its exact Parquet layout.
const RETAINED_HOST_VERSION = "2026-10-26";
export const StoredPlannerHostSchema = HostFingerprintRowSchema.safeExtend({
  version: z.literal(RETAINED_HOST_VERSION),
  job_seconds: z.int().nonnegative().nullable().default(null),
});

export function projectPlannerHost(row: HostHardwareRow | HostFingerprintRow): HostHardwareRow | HostFingerprintRow {
  if ("job_seconds" in row) {
    const { job_seconds: _retired, ...readings } = row;
    return readings;
  }
  return row;
}

export async function readMetadataRegistrations(path: string | URL): Promise<MetadataRegistrations> {
  const registry = RegistrySchema.parse(await Bun.file(path).json());
  const entries = LedgerSchema.options.map(name => {
    const matches = registry.families.flatMap(family => family.ledgers.filter(ledger => ledger.name === name)
      .map(ledger => ({ ...ledger, family: family.name, lifecycle_status: family.lifecycle_status })));
    if (matches.length !== 1) throw new Error(`registrations.${name}: exactly one registered ledger is required`);
    const entry = matches[0]!;
    return [name, {
      ...entry, grain: z.literal("raw-and-compact").parse(entry.grain),
      prefix: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]*$/)).min(1).parse(entry.prefix),
    }] as const;
  });
  const registration = (name: MetadataLedger) => entries.find(([key]) => key === name)![1];
  return {
    "discovered-articles": registration("discovered-articles"), "selected-articles": registration("selected-articles"),
    "rejected-articles": registration("rejected-articles"),
    "feed-health-state": registration("feed-health-state"), "plan-runs": registration("plan-runs"),
    "host-fingerprint": registration("host-fingerprint"),
    "task-performance": registration("task-performance"),
  };
}

export function hostWriter(identity: ExecutionIdentity, historical = false) {
  const { job, ...execution } = ExecutionIdentitySchema.parse(identity);
  return WriterIdentitySchema.parse({
    ...execution, job: historical ? null : job, pipeline_name: plannerPipeline(job),
    task_name: job, shard: 0, producer: HOST_FINGERPRINT_PRODUCER,
  });
}

export function identifyMetadataPath(path: string, registrations: MetadataRegistrations) {
  const name = LedgerSchema.options.find(name => path.startsWith(`raw/${registrations[name].prefix.join("/")}/`));
  if (name === undefined) throw new Error("delivery: expected one exact registered workflow raw UUID Parquet path");
  const registration = registrations[name];
  if (registration.name !== name || registration.lifecycle_status !== "active"
    || registration.grain !== "raw-and-compact" || registration.prefix.some(part => !/^[a-z0-9][a-z0-9-]*$/.test(part))) {
    throw new Error("delivery: metadata registration is not active and declared");
  }
  const suffix = path.slice(`raw/${registration.prefix.join("/")}/`.length).split("/");
  const file = suffix[3];
  if (suffix.length !== 4 || file === undefined
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.parquet$/.test(file)) {
    throw new Error("delivery: expected one exact registered workflow raw UUID Parquet path");
  }
  const covers = DateStampSchema.parse(suffix.slice(0, 3).join("-"));
  return { ledger: name, covers, file_id: file.slice(0, -8) };
}

async function resolveMetadataFile(root: string, path: string) {
  if (path.startsWith("/") || /[:\\\u0000-\u001f\u007f]/.test(path)
    || path.split("/").some(part => part === "" || part === "." || part === "..")) throw new Error("delivery: output escapes state root");
  let file = await realpath(root);
  const parts = path.split("/");
  for (const [index, part] of parts.entries()) {
    file = join(file, part);
    const info = await lstat(file);
    if (info.isSymbolicLink() || !(index === parts.length - 1 ? info.isFile() : info.isDirectory())) {
      throw new Error("delivery: output contains a symlink or non-file parent");
    }
  }
  if (resolve(await realpath(file)) !== resolve(file)) throw new Error("delivery: output escapes state root");
  return file;
}

export async function verifyMetadataFile(root: string, path: string, registrations: MetadataRegistrations, identity: ExecutionIdentity) {
  const expected = ExecutionIdentitySchema.parse(identity);
  const named = identifyMetadataPath(path, registrations);
  const file = await resolveMetadataFile(root, path);
  if (named.ledger === "task-performance") {
    const actual = await readLedgerParquet<StoredTaskPerformanceRow>(file, named.ledger, TaskPerformanceRawContracts);
    const writer = plannerTaskWriter(expected);
    const row = actual.rows[0]?.row;
    if (actual.envelope.tier !== "raw" || actual.envelope.covers !== named.covers
      || named.covers !== expected.run_id.slice(0, 10) || actual.envelope.file_id !== named.file_id
      || !isDeepStrictEqual(actual.envelope.identity, { ...writer, job: null, producer: TASK_PERFORMANCE_PRODUCER })
      || actual.rows.length !== 1 || row?.date !== named.covers || row.run_id !== writer.run_id || row.shard !== writer.shard
      || row.pipeline_name !== writer.pipeline_name || row.task_name !== writer.task_name || row.task_kind !== "workflow-task") {
      throw new Error("delivery: task performance differs from its current planner execution");
    }
    return { ...named, envelope: actual.envelope, rows: [ReadTaskPerformanceRowSchema.parse(row)],
      content_sha256: actual.envelope.content_sha256, row_count: actual.rows.length };
  }
  if (named.ledger === "host-fingerprint") {
    const actual = await readLedgerParquet<HostHardwareRow | HostFingerprintRow>(file, named.ledger, [
      { schema: HostHardwareRowSchema, schemaVersion: HOST_HARDWARE_VERSION },
      { schema: StoredPlannerHostSchema, schemaVersion: RETAINED_HOST_VERSION },
    ]);
    const writer = hostWriter(expected, actual.envelope.row_schema_version === RETAINED_HOST_VERSION);
    if (actual.envelope.tier !== "raw" || actual.envelope.covers !== expected.run_id.slice(0, 10)
      || actual.envelope.covers !== named.covers || actual.envelope.file_id !== named.file_id
      || actual.rows.length !== 1 || actual.rows[0]!.row.date !== named.covers
      || actual.rows[0]!.row.version !== actual.envelope.row_schema_version
      || !isDeepStrictEqual(actual.envelope.identity, writer)) {
      throw new Error("delivery: host output differs from its current execution identity");
    }
    return { ...named, envelope: actual.envelope, rows: actual.rows.map(stored => projectPlannerHost(stored.row)),
      content_sha256: actual.envelope.content_sha256, row_count: actual.rows.length };
  }
  const contract: LedgerRowContract<object> = plannerContracts[named.ledger];
  const actual = await readPlannerParquet(file, named.ledger, contract);
  if (actual.envelope.tier !== "raw" || actual.envelope.covers !== named.covers
    || actual.envelope.file_id !== named.file_id || actual.envelope.row_schema_version !== contract.schemaVersion
    || actual.rows.length === 0 || (named.ledger !== "discovered-articles"
      && actual.rows.some(row => !("run_id" in row) || row.run_id !== expected.run_id
        || !("attempt" in row) || row.attempt !== expected.attempt))) {
    throw new Error("delivery: planner output differs from its current execution identity");
  }
  return { ...named, envelope: actual.envelope, rows: actual.rows,
    content_sha256: actual.envelope.content_sha256, row_count: actual.rows.length };
}
