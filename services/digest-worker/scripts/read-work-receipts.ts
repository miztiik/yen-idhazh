/** Admit only the job's verified Record, machine and trace bytes to Work delivery. */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  HOST_HARDWARE_VERSION, HostHardwareRowSchema,
  ReadTaskPerformanceRowSchema, Sha256Schema, TaskPerformanceRawContracts,
} from "@idhazh/common-contracts";
import type { StoredTaskPerformanceRow, WriterIdentity } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { WORK_TRACE_SCOPE } from "@idhazh/common-contracts/schemas/work-receipts-manifest";
import { verifyHostFingerprintFile } from "@idhazh/host-probes/machine-telemetry";
import { readPrivateRawDay, regularLedgerPath } from "@idhazh/ledger-file-writer";
import { verifyTaskPerformanceReceipt } from "@idhazh/task-performance/api";
import {
  dayPath, deriveWorkReceipt, digestTracePaths, hostFingerprintWriter, HOST_FINGERPRINT_LEDGER, RECORD_LEDGER_NAMES,
  registration, taskPerformanceWriter, TASK_PERFORMANCE_LEDGER, VISUAL_ATTEMPT_LEDGER, WORK_RECEIPT_ROOTS, WORK_TASK_NAMES,
} from "../../digest-publisher/src/derive-work-receipt-scopes";
import type { DerivedWorkReceipt, WorkReceiptEntry } from "../../digest-publisher/src/derive-work-receipt-scopes";
import type { WorkDeliveryReceipt, WorkWriteScope } from "../../digest-publisher/src/verify-work-receipts";
import type { DigestRecordCompletedFile } from "../src/prepare-digest-record-delivery";
import { digestTraceLifecycle, readSealedDigestTrace } from "../src/record-digest-trace";
import { readRetainedWorkVisualAttempts } from "./retain-work-visual-attempts";

const HOST_ROW = { schema: HostHardwareRowSchema, schemaVersion: HOST_HARDWARE_VERSION };
type ScopeInput = { date: string; writer: WriterIdentity; configDirectory: string };
type Evidence = { receipts: WorkDeliveryReceipt[]; scopes: WorkWriteScope[] };

async function fileHash(root: string, path: string) {
  const file = await regularLedgerPath(root, path, "file", () => new Error("Work receipt does not name a private file"));
  return createHash("sha256").update(await readFile(file)).digest("hex");
}

function derive(catalog: LedgerCatalog, input: ScopeInput, entry: WorkReceiptEntry): DerivedWorkReceipt {
  return deriveWorkReceipt({ catalog, date: input.date, writer: input.writer, entry });
}

/** Admit what the reader observed only when it is exactly where the shared derivation puts that file. */
function addReceipt(
  evidence: Evidence, derived: DerivedWorkReceipt, root: keyof typeof WORK_RECEIPT_ROOTS,
  path: string, sha256: string,
) {
  if (derived.receipt.sourcePath !== `${WORK_RECEIPT_ROOTS[root]}/${path}`) {
    throw new Error("Work receipt path differs from its derivation");
  }
  evidence.scopes.push(derived.scope);
  evidence.receipts.push({ ...derived.receipt, fileSha256: sha256 });
}

export async function readWorkHostReceipt(
  input: ScopeInput & { performanceDirectory: string }, catalog: LedgerCatalog,
) {
  const entry = registration(catalog, HOST_FINGERPRINT_LEDGER);
  const writer = hostFingerprintWriter(input.writer);
  let receipt;
  for await (const file of readPrivateRawDay(input.performanceDirectory, entry, input.date, HOST_ROW)) {
    if (receipt !== undefined || !isDeepStrictEqual(file.envelope.identity, writer)) {
      throw new Error("Foreign or duplicate Work host evidence");
    }
    receipt = await verifyHostFingerprintFile({
      stateRoot: input.performanceDirectory, configRoot: input.configDirectory,
      date: input.date, execution: writer, receipt: file.receipt,
    });
  }
  return { receipt, writer, day: dayPath(entry, input.date) };
}

/** Record files have already been verified by the Record command that returned them. */
export async function readWorkDeliveryEvidence(input: ScopeInput & {
  performanceDirectory: string; stateRoot: string;
  assignedItemIds: ReadonlySet<string>;
  recordFiles: readonly DigestRecordCompletedFile[];
  warn: (stage: string) => void;
}): Promise<Evidence> {
  const registryPath = join(input.configDirectory, "ledgers.json");
  const catalog = parseLedgerCatalog(await Bun.file(registryPath).json());
  const evidence: Evidence = { receipts: [], scopes: [] };
  const recordScopes = [...RECORD_LEDGER_NAMES, VISUAL_ATTEMPT_LEDGER].map(name => ({
    name, day: dayPath(registration(catalog, name), input.date),
  }));
  const seenRecord = new Set<string>();
  function addRecordFile(file: DigestRecordCompletedFile, output: Evidence, isVisual: boolean) {
    const scope = recordScopes.find(({ day }) => file.source_path.startsWith(`${day}/`));
    if (scope === undefined || (scope.name === VISUAL_ATTEMPT_LEDGER) !== isVisual) {
      throw new Error("Record output falls outside its registered Work shard scope");
    }
    const path = `${scope.day}/${file.receipt.file_id}.parquet`;
    if (file.date !== input.date || file.shard !== input.writer.shard || file.target_path !== `state/${path}`
      || file.source_path !== path || (scope.name !== VISUAL_ATTEMPT_LEDGER && file.visual_id !== undefined)) {
      throw new Error("Record output falls outside its registered Work shard scope");
    }
    const visualId = scope.name === VISUAL_ATTEMPT_LEDGER ? Sha256Schema.parse(file.visual_id) : undefined;
    const name = visualId === undefined ? scope.name : `${scope.name}:${visualId}`;
    const derived = derive(catalog, input, { scope: name, fileId: file.receipt.file_id });
    if (!isDeepStrictEqual(file.writer, derived.scope.writer) || seenRecord.has(name)) {
      throw new Error("Record output has a foreign or duplicate Work writer");
    }
    seenRecord.add(name);
    addReceipt(output, derived, "state", file.source_path, file.file_sha256);
  }
  for (const file of input.recordFiles) addRecordFile(file, evidence, false);

  try {
    const visual: Evidence = { receipts: [], scopes: [] };
    for (const file of await readRetainedWorkVisualAttempts({ ...input, catalog })) addRecordFile(file, visual, true);
    evidence.receipts.push(...visual.receipts);
    evidence.scopes.push(...visual.scopes);
  } catch { input.warn("visual_attempt_evidence_refused"); }

  let hostUnitId: string | undefined;
  try {
    const host = await readWorkHostReceipt(input, catalog);
    if (host.receipt !== undefined) {
      addReceipt(evidence,
        derive(catalog, input, { scope: HOST_FINGERPRINT_LEDGER, fileId: basename(host.receipt.path, ".parquet") }),
        "performance", host.receipt.path, await fileHash(input.performanceDirectory, host.receipt.path));
      hostUnitId = host.receipt.unit_id;
    }
  } catch {
    input.warn("host_evidence_refused");
  }

  try {
    const entry = registration(catalog, TASK_PERFORMANCE_LEDGER);
    const day = dayPath(entry, input.date);
    const tasks: Evidence = { receipts: [], scopes: [] };
    const seenTasks = new Set<string>();
    for await (const file of readPrivateRawDay<StoredTaskPerformanceRow>(
      input.performanceDirectory, entry, input.date, TaskPerformanceRawContracts,
    )) {
      const task = WORK_TASK_NAMES.find(name => name === file.envelope.identity.task_name);
      if (task === undefined || seenTasks.has(task) || file.rows.length !== 1) {
        throw new Error("Work Task Performance evidence has an unknown or duplicate task");
      }
      seenTasks.add(task);
      const writer = taskPerformanceWriter(input.writer, task);
      const row = ReadTaskPerformanceRowSchema.parse(file.rows[0]?.row);
      const kind = task === "serve-summarizer" ? "model-serving" : "workflow-task";
      if (row.date !== input.date || row.run_id !== writer.run_id || row.pipeline_name !== writer.pipeline_name
        || row.shard !== writer.shard || row.task_name !== task || row.task_kind !== kind
        || (task === "work" && (row.work_window !== "ready-work" || row.completed_count === null))
        || (task !== "work" && task !== "serve-summarizer"
          && (row.started_at !== null || row.finished_at !== null || row.work_window !== null))
        || !isDeepStrictEqual(file.envelope.identity, writer)) {
        throw new Error("Work Task Performance row differs from its trusted execution");
      }
      if (row.host_unit_id !== null && row.host_unit_id !== hostUnitId) {
        input.warn("task_evidence_missing_opening");
        continue;
      }
      const path = `${day}/${file.envelope.file_id}.parquet`;
      if (file.receipt.path !== path) throw new Error("Work Task Performance file differs from its registered path");
      await verifyTaskPerformanceReceipt({
        outputRoot: input.performanceDirectory, registryPath, writer: {
          run_id: writer.run_id, attempt: writer.attempt, pipeline_name: row.pipeline_name,
          task_name: task, shard: writer.shard, git_sha: writer.git_sha,
        }, row, receipt: file.receipt,
      });
      addReceipt(tasks, derive(catalog, input, { scope: task, fileId: file.envelope.file_id }), "performance", path,
        await fileHash(input.performanceDirectory, path));
    }
    evidence.receipts.push(...tasks.receipts);
    evidence.scopes.push(...tasks.scopes);
  } catch {
    input.warn("task_evidence_refused");
  }

  try {
    const trace = digestTraceLifecycle(catalog);
    const paths = digestTracePaths(input.writer);
    if (!paths.source_path.startsWith(`${trace.family}/${input.date.replaceAll("-", "/")}/`)) {
      throw new Error("Work trace path differs from the registered day");
    }
    const file = await readSealedDigestTrace({
      writer: input.writer, directory: input.performanceDirectory, assignedItemIds: input.assignedItemIds,
    });
    if (file !== undefined) {
      if (trace.status !== "active") throw new Error("Work trace belongs to an inactive ledger");
      addReceipt(evidence, derive(catalog, input, { scope: WORK_TRACE_SCOPE, fileId: null }),
        "performance", paths.source_path, file.file_sha256);
    }
  } catch {
    input.warn("trace_evidence_refused");
  }
  return evidence;
}
