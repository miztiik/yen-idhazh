/** Verify completed model-guardrails, host-fingerprint, and task-performance Parquet files before Git delivery. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  CanaryRunRowContract,
  CanaryVerdictRowContract,
  CurrentTaskPerformanceRowSchema,
  HOST_FINGERPRINT_PRODUCER,
  HOST_HARDWARE_VERSION,
  HostHardwareRowSchema,
  TASK_PERFORMANCE_VERSION,
} from "@idhazh/common-contracts";
import type {
  CanaryRunRow,
  CanaryVerdictRow,
  CurrentTaskPerformanceRow,
  HostHardwareRow,
  WriterIdentity,
} from "@idhazh/common-contracts";
import type { DeliveryFileMapping } from "@idhazh/data-delivery-api/contracts";
import { PersistedLedgerFileSchema, readPrivateRawDay } from "@idhazh/ledger-file-writer";
import type { LedgerRegistration, PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import { TASK_PERFORMANCE_PRODUCER } from "@idhazh/task-performance/api";
import { MODEL_GUARDRAILS_PRODUCER } from "./declare-event-source";
import { JUDGE_PRODUCER } from "./judge-canaries";

export type GuardrailsMode = "run" | "judge";

export type GuardrailsExecutionIdentity = {
  run_id: string;
  attempt: number;
  pipeline_name: string;
  task_name: string;
  shard: number;
  git_sha: string;
  job: string | null;
};

type GuardrailsLedgerName = "canary-runs" | "canary-verdicts" | "host-fingerprint" | "task-performance";
type GuardrailsRegistrations = Readonly<Record<GuardrailsLedgerName, LedgerRegistration>>;

const RegistrySchema = z.object({
  families: z.array(z.object({
    name: z.string().min(1),
    lifecycle_status: z.enum(["active", "paused", "retired"]),
    ledgers: z.array(z.object({
      name: z.string().min(1),
      grain: z.string().min(1),
      prefix: z.array(z.string().min(1)).nullable(),
    })),
  })),
});

const LEDGER_NAMES: readonly GuardrailsLedgerName[] = [
  "canary-runs",
  "canary-verdicts",
  "host-fingerprint",
  "task-performance",
];

const HOST_CONTRACT = { schema: HostHardwareRowSchema, schemaVersion: HOST_HARDWARE_VERSION };
const TASK_CONTRACT = { schema: CurrentTaskPerformanceRowSchema, schemaVersion: TASK_PERFORMANCE_VERSION };

export async function loadGuardrailsDeliveryRegistrations(configRoot: string): Promise<GuardrailsRegistrations> {
  const raw = JSON.parse(await readFile(join(configRoot, "ledgers.json"), "utf8"));
  const registry = RegistrySchema.parse(raw);
  const resolved = {} as Record<GuardrailsLedgerName, LedgerRegistration>;
  for (const name of LEDGER_NAMES) {
    const matches = registry.families.flatMap(family =>
      family.ledgers
        .filter(ledger => ledger.name === name)
        .map(ledger => ({ ...ledger, family: family.name, lifecycle_status: family.lifecycle_status })),
    );
    if (matches.length !== 1) {
      throw new Error(`Expected exactly one registered ledger named ${name}`);
    }
    const entry = matches[0]!;
    if (entry.grain !== "raw-and-compact" || !entry.prefix || entry.prefix.length === 0) {
      throw new Error(`Ledger ${name} must be registered as raw-and-compact with a prefix`);
    }
    resolved[name] = {
      name: entry.name,
      family: entry.family,
      grain: "raw-and-compact",
      prefix: entry.prefix,
      lifecycle_status: entry.lifecycle_status,
    };
  }
  return resolved;
}

export function permittedLedgersForMode(mode: GuardrailsMode): readonly GuardrailsLedgerName[] {
  return mode === "judge"
    ? ["canary-verdicts", "host-fingerprint", "task-performance"]
    : ["canary-runs", "host-fingerprint", "task-performance"];
}

export function permittedPathsForMode(
  mode: GuardrailsMode,
  registrations: GuardrailsRegistrations,
): string[] {
  return permittedLedgersForMode(mode).map(name => `state/raw/${registrations[name].prefix.join("/")}`);
}

function expectedWriter(
  ledger: GuardrailsLedgerName,
  execution: GuardrailsExecutionIdentity,
): WriterIdentity {
  if (ledger === "host-fingerprint") {
    return {
      run_id: execution.run_id,
      attempt: execution.attempt,
      job: execution.job,
      pipeline_name: execution.pipeline_name,
      task_name: execution.task_name,
      shard: execution.shard,
      producer: HOST_FINGERPRINT_PRODUCER,
      git_sha: execution.git_sha,
    };
  }
  if (ledger === "task-performance") {
    return {
      run_id: execution.run_id,
      attempt: execution.attempt,
      job: null,
      pipeline_name: execution.pipeline_name,
      task_name: execution.task_name,
      shard: execution.shard,
      producer: TASK_PERFORMANCE_PRODUCER,
      git_sha: execution.git_sha,
    };
  }
  return {
    run_id: execution.run_id,
    attempt: execution.attempt,
    job: null,
    pipeline_name: execution.pipeline_name,
    task_name: ledger === "canary-verdicts" ? "judge-model-canaries" : "run-model-canaries",
    shard: execution.shard,
    producer: ledger === "canary-verdicts" ? JUDGE_PRODUCER : MODEL_GUARDRAILS_PRODUCER,
    git_sha: execution.git_sha,
  };
}

function matchReceipt(
  receipt: PersistedLedgerFile,
  actual: { receipt: PersistedLedgerFile },
): boolean {
  return (
    actual.receipt.path === receipt.path
    && actual.receipt.file_id === receipt.file_id
    && actual.receipt.unit_id === receipt.unit_id
    && actual.receipt.covers === receipt.covers
    && actual.receipt.content_sha256 === receipt.content_sha256
    && actual.receipt.row_count === receipt.row_count
  );
}

export async function verifyHostFingerprintFile(input: {
  stateRoot: string;
  configRoot: string;
  date: string;
  execution: GuardrailsExecutionIdentity;
  receipt: PersistedLedgerFile;
}): Promise<PersistedLedgerFile & { unit_id: string }> {
  const receipt = PersistedLedgerFileSchema.required({ unit_id: true }).parse(input.receipt);
  const registrations = await loadGuardrailsDeliveryRegistrations(input.configRoot);
  const registration = registrations["host-fingerprint"];
  if (receipt.covers !== input.date) {
    throw new Error("Host fingerprint receipt covers a different UTC day");
  }
  const writer = expectedWriter("host-fingerprint", input.execution);
  for await (const file of readPrivateRawDay<HostHardwareRow>(
    input.stateRoot,
    registration,
    input.date,
    HOST_CONTRACT,
  )) {
    if (!matchReceipt(receipt, file)) continue;
    const row = file.rows[0]?.row;
    if (
      file.rows.length !== 1
      || row?.date !== input.date
      || !isDeepStrictEqual(file.envelope.identity, writer)
    ) {
      throw new Error("Host fingerprint Parquet differs from the current execution identity");
    }
    return receipt;
  }
  throw new Error(`Host fingerprint receipt was not found under ${input.stateRoot}: ${receipt.path}`);
}

export async function verifyGuardrailsDeliveryFiles(input: {
  stateRoot: string;
  configRoot: string;
  date: string;
  mode: GuardrailsMode;
  execution: GuardrailsExecutionIdentity;
  files: readonly PersistedLedgerFile[];
  expectedHostUnitId: string | null;
}): Promise<{ files: DeliveryFileMapping[]; permittedPaths: string[] }> {
  const registrations = await loadGuardrailsDeliveryRegistrations(input.configRoot);
  const allowedLedgers = permittedLedgersForMode(input.mode);
  const permittedPaths = permittedPathsForMode(input.mode, registrations);

  const seenPaths = new Set<string>();
  const verified: DeliveryFileMapping[] = [];

  for (const rawFile of input.files) {
    const receipt = PersistedLedgerFileSchema.parse(rawFile);
    if (seenPaths.has(receipt.path)) {
      throw new Error(`Duplicate delivery path: ${receipt.path}`);
    }
    seenPaths.add(receipt.path);
    if (receipt.covers !== input.date) {
      throw new Error(`Delivery receipt covers ${receipt.covers}, expected ${input.date}`);
    }

    const ledger = allowedLedgers.find(name =>
      receipt.path.startsWith(`raw/${registrations[name].prefix.join("/")}/`),
    );
    if (ledger === undefined) {
      throw new Error(`Delivery path is outside permitted ledgers for ${input.mode} mode: ${receipt.path}`);
    }

    const registration = registrations[ledger];
    const writer = expectedWriter(ledger, input.execution);
    let found = false;

    if (ledger === "host-fingerprint") {
      for await (const file of readPrivateRawDay<HostHardwareRow>(
        input.stateRoot,
        registration,
        input.date,
        HOST_CONTRACT,
      )) {
        if (!matchReceipt(receipt, file)) continue;
        const row = file.rows[0]?.row;
        if (
          file.rows.length !== 1
          || row?.date !== input.date
          || !isDeepStrictEqual(file.envelope.identity, writer)
        ) {
          throw new Error("Host fingerprint Parquet differs from execution identity");
        }
        if (input.expectedHostUnitId !== null && file.envelope.unit_id !== input.expectedHostUnitId) {
          throw new Error("Host fingerprint unit_id differs from verified capture");
        }
        found = true;
        break;
      }
    } else if (ledger === "task-performance") {
      for await (const file of readPrivateRawDay<CurrentTaskPerformanceRow>(
        input.stateRoot,
        registration,
        input.date,
        TASK_CONTRACT,
      )) {
        if (!matchReceipt(receipt, file)) continue;
        const row = file.rows[0]?.row;
        if (
          file.rows.length !== 1
          || row?.date !== input.date
          || row.run_id !== writer.run_id
          || row.pipeline_name !== writer.pipeline_name
          || row.task_name !== writer.task_name
          || row.shard !== writer.shard
          || row.task_kind !== "workflow-task"
          || row.host_unit_id !== input.expectedHostUnitId
          || !isDeepStrictEqual(file.envelope.identity, writer)
        ) {
          throw new Error("Task performance Parquet differs from execution identity");
        }
        found = true;
        break;
      }
    } else if (ledger === "canary-runs") {
      for await (const file of readPrivateRawDay<CanaryRunRow>(
        input.stateRoot,
        registration,
        input.date,
        CanaryRunRowContract,
      )) {
        if (!matchReceipt(receipt, file)) continue;
        if (
          file.rows.length === 0
          || file.rows.some(entry => entry.row.date !== input.date || entry.row.run_id !== writer.run_id)
          || !isDeepStrictEqual(file.envelope.identity, writer)
        ) {
          throw new Error("Canary runs Parquet differs from execution identity");
        }
        found = true;
        break;
      }
    } else {
      for await (const file of readPrivateRawDay<CanaryVerdictRow>(
        input.stateRoot,
        registration,
        input.date,
        CanaryVerdictRowContract,
      )) {
        if (!matchReceipt(receipt, file)) continue;
        if (
          file.rows.length === 0
          || file.rows.some(entry => entry.row.date !== input.date || entry.row.run_id !== writer.run_id)
          || !isDeepStrictEqual(file.envelope.identity, writer)
        ) {
          throw new Error("Canary verdicts Parquet differs from execution identity");
        }
        found = true;
        break;
      }
    }

    if (!found) {
      throw new Error(`Verified Parquet file not found for receipt: ${receipt.path}`);
    }
    verified.push({
      source_path: receipt.path,
      target_path: `state/${receipt.path}`,
    });
  }

  return { files: verified, permittedPaths };
}
