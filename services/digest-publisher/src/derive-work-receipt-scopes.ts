/** Which paths, scope and writer does one Work receipt file have, given only its scope, file id, day and the shard's identity? */
import { FileIdSchema, HOST_FINGERPRINT_PRODUCER, WriterIdentitySchema } from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { WORK_TRACE_SCOPE } from "@idhazh/common-contracts/schemas/work-receipts-manifest";
import type { LedgerRegistration } from "@idhazh/ledger-file-writer";
import { TASK_PERFORMANCE_PRODUCER } from "@idhazh/task-performance/api";
import type { WorkDeliveryReceipt, WorkWriteScope } from "./verify-work-receipts";

export const WORK_RECEIPT_ROOTS = { state: "state", performance: "performance" } as const;
export const WORK_PRODUCER = "services.digest_worker";
export const VISUAL_ATTEMPT_LEDGER = "visual-design-attempts";
export const RECORD_LEDGER_NAMES = ["item-health", "summary-quality-evals"] as const;
export const WORK_TASK_NAMES = [
  "work", "serve-summarizer", "encode-search-texts", "score-faithfulness-window", "run-ner-spacy",
] as const;
export const HOST_FINGERPRINT_LEDGER = "host-fingerprint";
export const TASK_PERFORMANCE_LEDGER = "task-performance";
/** The trace scope is named for its ledger. */
export const TRACE_LEDGER = WORK_TRACE_SCOPE;
export const TRACE_MEMBER = "trace.jsonl";
const VISUAL_ATTEMPT_PRODUCER = "idhazh.telemetry.visual_attempts";
const RECORD_PRODUCER = "stages.record";
const VISUAL_SCOPE = new RegExp(`^${VISUAL_ATTEMPT_LEDGER}:([0-9a-f]{64})$`);

/** The identity a Work shard writes under; Work and Assembly both derive it, so neither takes it from the other. */
export function workShardWriter(input: { runId: string; attempt: number; revision: string; shard: number }): WriterIdentity {
  return WriterIdentitySchema.parse({
    run_id: input.runId, attempt: input.attempt, pipeline_name: "digest", task_name: "work", shard: input.shard,
    job: "work", producer: WORK_PRODUCER, git_sha: input.revision,
  });
}

export function digestVisualAttemptWriter(work: WriterIdentity, visualId: string): WriterIdentity {
  return WriterIdentitySchema.parse({
    ...work, pipeline_name: null, task_name: null, job: "work",
    producer: `${VISUAL_ATTEMPT_PRODUCER}:${visualId}`,
  });
}

export function recordLedgerWriter(work: WriterIdentity): WriterIdentity {
  return { ...work, producer: RECORD_PRODUCER };
}

export function hostFingerprintWriter(work: WriterIdentity) {
  if (work.pipeline_name !== "digest" || work.task_name !== "work" || work.job !== "work") {
    throw new Error("Host proof requires a Work identity");
  }
  return { ...work, pipeline_name: work.pipeline_name, task_name: work.task_name, producer: HOST_FINGERPRINT_PRODUCER };
}

export function taskPerformanceWriter(work: WriterIdentity, task: string): WriterIdentity {
  return { ...work, task_name: task, producer: TASK_PERFORMANCE_PRODUCER, job: null };
}

export function digestTracePaths(writerInput: WriterIdentity) {
  const writer = WriterIdentitySchema.parse(writerInput);
  if (writer.job !== "work") throw new Error("Digest trace requires a Work writer");
  const [year, month, day] = writer.run_id.split("-");
  const name = `${writer.run_id}-${writer.attempt}-${writer.job}-${String(writer.shard).padStart(2, "0")}.jsonl`;
  const source_path = `${TRACE_LEDGER}/${year}/${month}/${day}/${name}`;
  return { source_path, target_path: `state/${source_path}` };
}

export function registration(catalog: LedgerCatalog, name: string): LedgerRegistration {
  const entry = catalog.require(name);
  const family = catalog.families.find(group => group.ledgers.includes(entry));
  if (!family || entry.grain !== "raw-and-compact") {
    throw new Error(`Work requires a registered raw ledger: ${name}`);
  }
  return { name, family: family.name, grain: entry.grain, prefix: entry.prefix.split("/"),
    lifecycle_status: family.lifecycle_status };
}

export function dayPath(entry: LedgerRegistration, date: string): string {
  return ["raw", ...entry.prefix, ...date.split("-")].join("/");
}

export type WorkReceiptEntry = { scope: string; fileId: string | null };
export type DerivedWorkReceipt = {
  receipt: Omit<WorkDeliveryReceipt, "fileSha256">;
  scope: WorkWriteScope;
  /** The file's flat name inside the sealed receipts archive; it never contains a separator. */
  member: string;
  /** The ledger whose row contract the file answers to. */
  ledger: string;
};

/** Everything but the SHA-256 of one receipt, recomputed from config, the day and the shard identity. */
export function deriveWorkReceipt(input: {
  catalog: LedgerCatalog;
  date: string;
  writer: WriterIdentity;
  entry: WorkReceiptEntry;
}): DerivedWorkReceipt {
  const work = WriterIdentitySchema.parse(input.writer);
  const { scope, fileId } = input.entry;
  const finish = (
    ledger: string, root: keyof typeof WORK_RECEIPT_ROOTS, path: string, writer: WriterIdentity, paths: string[],
    member: string,
  ): DerivedWorkReceipt => ({
    receipt: {
      sourcePath: `${WORK_RECEIPT_ROOTS[root]}/${path}`, targetPath: `state/${path}`,
      scope, writer, date: input.date, shard: work.shard,
    },
    scope: { name: scope, paths, writer },
    member,
    ledger,
  });
  if (scope === WORK_TRACE_SCOPE) {
    if (fileId !== null) throw new Error("The trace file has no file id");
    const { source_path, target_path } = digestTracePaths(work);
    return finish(TRACE_LEDGER, "performance", source_path, work, [target_path], TRACE_MEMBER);
  }
  const member = `${FileIdSchema.parse(fileId)}.parquet`;
  const ledgerFile = (ledger: string) => {
    const directory = dayPath(registration(input.catalog, ledger), input.date);
    return { directory, path: `${directory}/${member}` };
  };
  const visual = VISUAL_SCOPE.exec(scope);
  if (visual !== null) {
    const { path } = ledgerFile(VISUAL_ATTEMPT_LEDGER);
    return finish(VISUAL_ATTEMPT_LEDGER, "state", path, digestVisualAttemptWriter(work, visual[1]!),
      [`state/${path}`], member);
  }
  if ((RECORD_LEDGER_NAMES as readonly string[]).includes(scope)) {
    const { directory, path } = ledgerFile(scope);
    return finish(scope, "state", path, recordLedgerWriter(work), [`state/${directory}`], member);
  }
  if (scope === HOST_FINGERPRINT_LEDGER) {
    const { directory, path } = ledgerFile(HOST_FINGERPRINT_LEDGER);
    return finish(HOST_FINGERPRINT_LEDGER, "performance", path, hostFingerprintWriter(work), [`state/${directory}`], member);
  }
  if ((WORK_TASK_NAMES as readonly string[]).includes(scope)) {
    const { path } = ledgerFile(TASK_PERFORMANCE_LEDGER);
    return finish(TASK_PERFORMANCE_LEDGER, "performance", path, taskPerformanceWriter(work, scope), [`state/${path}`], member);
  }
  throw new Error(`Unregistered Work receipt scope: ${scope}`);
}
