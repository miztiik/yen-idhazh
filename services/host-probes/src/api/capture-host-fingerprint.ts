/** How is one execution's host fingerprint captured over the machine listener and its completed file verified? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  HOST_FINGERPRINT_PRODUCER,
  HOST_HARDWARE_VERSION,
  HostHardwareRowSchema,
} from "@idhazh/common-contracts";
import type { HostHardwareRow, OperationMetadata, WriterIdentity } from "@idhazh/common-contracts";
import { pinFingerprintTarget, requestFingerprint } from "@idhazh/host-fingerprints/client";
import {
  loadConfig as loadFingerprintConfig,
  loadSettings as loadFingerprintSettings,
} from "@idhazh/host-fingerprints/config";
import { PersistedLedgerFileSchema, readPrivateRawDay } from "@idhazh/ledger-file-writer";
import type { LedgerRegistration, PersistedLedgerFile } from "@idhazh/ledger-file-writer";

export type MachineTelemetryExecution = {
  run_id: string;
  attempt: number;
  pipeline_name: string;
  task_name: string;
  shard: number;
  git_sha: string;
  job: string | null;
};

/** The opening fingerprint as the machine wrote it and the caller verified it: the completed file, and the unit the task reading links to. */
export type RecordedOpening = { file: PersistedLedgerFile; hostUnitId: string };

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

const HOST_CONTRACT = { schema: HostHardwareRowSchema, schemaVersion: HOST_HARDWARE_VERSION };

export function fingerprintWriter(execution: MachineTelemetryExecution): WriterIdentity {
  return { ...execution, producer: HOST_FINGERPRINT_PRODUCER };
}

export async function captureMachineFingerprint(input: {
  configRoot: string; origin: string; date: string; writer: WriterIdentity; pid: number; signal: AbortSignal;
  /** The caller's operation, so the listener's fingerprint events join its trace. */
  context?: OperationMetadata;
}) {
  const [config, settings] = await Promise.all([
    loadFingerprintConfig(join(input.configRoot, "host-fingerprints.json")),
    loadFingerprintSettings(join(input.configRoot, "idhazh.json")),
  ]);
  if (!settings.observability.host_fingerprint) return undefined;
  const target = await pinFingerprintTarget(input.pid, config);
  return requestFingerprint(
    input.origin, { date: input.date, writer: input.writer, target }, config, settings, input.signal, input.context,
  );
}

export async function loadHostFingerprintRegistration(configRoot: string): Promise<LedgerRegistration> {
  const raw = JSON.parse(await readFile(join(configRoot, "ledgers.json"), "utf8"));
  const registry = RegistrySchema.parse(raw);
  const matches = registry.families.flatMap(family =>
    family.ledgers
      .filter(ledger => ledger.name === "host-fingerprint")
      .map(ledger => ({ ...ledger, family: family.name, lifecycle_status: family.lifecycle_status })),
  );
  if (matches.length !== 1) {
    throw new Error("Expected exactly one registered ledger named host-fingerprint");
  }
  const entry = matches[0]!;
  if (entry.grain !== "raw-and-compact" || !entry.prefix || entry.prefix.length === 0) {
    throw new Error("Ledger host-fingerprint must be registered as raw-and-compact with a prefix");
  }
  return {
    name: entry.name,
    family: entry.family,
    grain: "raw-and-compact",
    prefix: entry.prefix,
    lifecycle_status: entry.lifecycle_status,
  };
}

export async function readVerifiedHostFingerprintFile(input: {
  stateRoot: string;
  configRoot: string;
  date: string;
  execution: MachineTelemetryExecution;
  receipt: PersistedLedgerFile;
}) {
  const receipt = PersistedLedgerFileSchema.required({ unit_id: true }).parse(input.receipt);
  const registration = await loadHostFingerprintRegistration(input.configRoot);
  if (receipt.covers !== input.date) {
    throw new Error("Host fingerprint receipt covers a different UTC day");
  }
  const writer = fingerprintWriter(input.execution);
  for await (const file of readPrivateRawDay<HostHardwareRow>(
    input.stateRoot,
    registration,
    input.date,
    HOST_CONTRACT,
  )) {
    if (
      file.receipt.path !== receipt.path
      || file.receipt.file_id !== receipt.file_id
      || file.receipt.unit_id !== receipt.unit_id
      || file.receipt.covers !== receipt.covers
      || file.receipt.content_sha256 !== receipt.content_sha256
      || file.receipt.row_count !== receipt.row_count
    ) {
      continue;
    }
    const row = file.rows[0]?.row;
    if (
      file.rows.length !== 1
      || row?.date !== input.date
      || !isDeepStrictEqual(file.envelope.identity, writer)
    ) {
      throw new Error("Host fingerprint Parquet differs from the current execution identity");
    }
    return { receipt, row };
  }

  throw new Error(`Host fingerprint receipt was not found under ${input.stateRoot}: ${receipt.path}`);
}

export async function verifyHostFingerprintFile(input: Parameters<typeof readVerifiedHostFingerprintFile>[0]) {
  return (await readVerifiedHostFingerprintFile(input)).receipt;
}
