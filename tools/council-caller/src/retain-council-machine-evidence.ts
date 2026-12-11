/** Check and retain one named machine Parquet file without changing its original writer. */
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  HOST_HARDWARE_VERSION, HostHardwareRowSchema, Sha256Schema,
  ReadTaskPerformanceRowSchema, TaskPerformanceRawContracts, WriterIdentitySchema,
} from "@idhazh/common-contracts";
import type { StoredTaskPerformanceRow, WriterIdentity } from "@idhazh/common-contracts";
import { verifyPrivateRawFile, writeAtomically } from "@idhazh/ledger-file-writer";
import type { LedgerRegistration, LedgerRowContract, PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import { councilDestination, measureBytes, readCouncilFile } from "@idhazh/model-guardrails/prepared-files";
import { readCouncilJson } from "./load-council-cell";

const PublicationReceiptSchema = z.strictObject({
  version: z.literal("2026-10-09"),
  identity: WriterIdentitySchema,
  writes: z.record(z.string(), Sha256Schema),
});
const RegistrySchema = z.object({ families: z.array(z.object({
  name: z.string(), lifecycle_status: z.enum(["active", "paused", "retired"]),
  ledgers: z.array(z.object({ name: z.string(), grain: z.string(), prefix: z.array(z.string()).nullable() })),
})) });
export const loadMachineRegistry = async (root: string) =>
  RegistrySchema.parse(await readCouncilJson(root, "config/ledgers.json"));
type MachineRegistry = Awaited<ReturnType<typeof loadMachineRegistry>>;

type MachineLedger = "task-performance" | "host-fingerprint";
type EvidenceScope = { date: string; writer: WriterIdentity };
const HostContract = { schema: HostHardwareRowSchema, schemaVersion: HOST_HARDWARE_VERSION };
export const COUNCIL_MACHINE_PIPELINE = "council";

function registrationOf(registry: MachineRegistry, name: MachineLedger): LedgerRegistration {
  const [family, ...otherFamilies] = registry.families.filter(candidate => candidate.name === name);
  const [ledger, ...otherLedgers] = family?.ledgers.filter(candidate => candidate.name === name) ?? [];
  if (family === undefined || otherFamilies.length !== 0 || otherLedgers.length !== 0
    || ledger?.grain !== "raw-and-compact" || !isDeepStrictEqual(ledger.prefix, [name])) {
    throw new Error("Machine ledger is outside its admitted raw path");
  }
  return { name, family: family.name, grain: ledger.grain, prefix: [name], lifecycle_status: family.lifecycle_status };
}

export function machineReceiptPath(scope: EvidenceScope, ledger: MachineLedger) {
  const { date, writer } = scope;
  return `machine-receipts/${date}/${writer.pipeline_name}-${writer.task_name}-${writer.shard}-${ledger}.json`;
}

export async function readMachineFile<T extends object>(input: EvidenceScope & {
  root: string; registry: MachineRegistry; state: string; path: string; ledger: MachineLedger;
  contract: LedgerRowContract<T> | LedgerRowContract<T>[];
}) {
  const id = z.uuid({ version: "v8" }).parse(input.path.split("/").at(-1)?.replace(/\.parquet$/, ""));
  const expected = `raw/${input.ledger}/${input.date.replaceAll("-", "/")}/${id}.parquet`;
  if (input.path !== expected) throw new Error("Machine evidence is outside its exact path");
  const bytes = await readCouncilFile(input.root, `${input.state}/${expected}`);
  const file = await verifyPrivateRawFile(bytes, id, registrationOf(input.registry, input.ledger), input.date, input.contract);
  const [held] = file.rows;
  if (file.rows.length !== 1 || held === undefined || !isDeepStrictEqual(file.envelope.identity, input.writer)
    || file.envelope.writer !== "idhazh_typescript.ledger.parquet") {
    throw new Error("Machine evidence belongs to another task or writer");
  }
  return { ...file, row: held.row, bytes };
}

async function readReceipt(root: string, path: string) {
  try {
    return PublicationReceiptSchema.parse(await readCouncilJson(root, path));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

type RetainedScope = EvidenceScope & { root: string; registry: MachineRegistry; store: string };

async function readRetainedMachineFile<T extends object>(
  input: RetainedScope, ledger: MachineLedger, contract: LedgerRowContract<T> | LedgerRowContract<T>[],
) {
  const receipt = await readReceipt(input.root, `${input.store}/${machineReceiptPath(input, ledger)}`);
  if (receipt === undefined) return undefined;
  const entries = Object.entries(receipt.writes);
  const [entry] = entries;
  if (!isDeepStrictEqual(receipt.identity, input.writer) || entries.length !== 1 || !entry?.[0].startsWith("state/")) {
    throw new Error("Machine receipt belongs to another runner");
  }
  const [path, digest] = entry;
  const found = await readMachineFile({
    ...input, state: `${input.store}/state`, path: path.slice("state/".length), ledger, contract,
  });
  if (measureBytes(found.bytes).sha256 !== digest) throw new Error("Machine evidence bytes changed");
  return found;
}

export function readCouncilOpening(input: RetainedScope) {
  return readRetainedMachineFile(input, "host-fingerprint", HostContract);
}

export async function readCouncilTask(input: RetainedScope & {
  kind: StoredTaskPerformanceRow["task_kind"]; subject?: string; hostUnit: string | null;
}) {
  const found = await readRetainedMachineFile<StoredTaskPerformanceRow>(input, "task-performance", TaskPerformanceRawContracts);
  if (found !== undefined && (found.row.task_kind !== input.kind || found.row.host_unit_id !== input.hostUnit
    || (input.subject !== undefined && found.row.subject_id !== input.subject))) {
    throw new Error("Machine observation belongs to another task or opening fingerprint");
  }
  return found === undefined ? undefined : { ...found, row: ReadTaskPerformanceRowSchema.parse(found.row) };
}

export async function verifyCouncilOpening(input: EvidenceScope & {
  root: string; registry: MachineRegistry; state: string; expected: PersistedLedgerFile;
  row: z.infer<typeof HostHardwareRowSchema>;
}) {
  const found = await readMachineFile({
    ...input, path: input.expected.path, ledger: "host-fingerprint", contract: HostContract,
  });
  if (!isDeepStrictEqual(found.receipt, input.expected) || !isDeepStrictEqual(found.row, input.row)) {
    throw new Error("Opening fingerprint does not match its completed receipt");
  }
  return found;
}

export async function placeMachineBytes(root: string, path: string, bytes: Buffer) {
  const target = await councilDestination(root, path, true);
  try {
    const prior = await readCouncilFile(root, path);
    if (!prior.equals(bytes)) throw new Error("Machine evidence would replace different bytes");
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    await writeAtomically(target, bytes);
  }
}

export async function retainCouncilMachineFile(input: EvidenceScope & {
  root: string; store: string; ledger: MachineLedger; file: { receipt: PersistedLedgerFile; bytes: Buffer };
}) {
  const path = `state/${input.file.receipt.path}`;
  const receiptPathInStore = `${input.store}/${machineReceiptPath(input, input.ledger)}`;
  const receipt = PublicationReceiptSchema.parse({
    version: "2026-10-09", identity: input.writer, writes: { [path]: measureBytes(input.file.bytes).sha256 },
  });
  const prior = await readReceipt(input.root, receiptPathInStore);
  if (prior !== undefined && !isDeepStrictEqual(prior, receipt)) {
    throw new Error("Machine receipt would replace another completed observation");
  }
  await placeMachineBytes(input.root, `${input.store}/${path}`, input.file.bytes);
  if (prior === undefined) {
    await writeAtomically(await councilDestination(input.root, receiptPathInStore), Buffer.from(JSON.stringify(receipt)));
  }
}
