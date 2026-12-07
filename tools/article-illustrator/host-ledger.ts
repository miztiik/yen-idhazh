/** Bind an illustrator runner's original fingerprint bytes to its exact workflow identity. */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import {
  AccountingDaySchema, CommitShaSchema, HOST_FINGERPRINT_PRODUCER, HOST_HARDWARE_VERSION,
  HostHardwareRowSchema, WriterIdentitySchema,
} from "@idhazh/common-contracts";
import { FingerprintWrittenSchema } from "@idhazh/host-fingerprints/response";
import { regularLedgerPath, verifyPrivateRawFile } from "@idhazh/ledger-file-writer";
import type { LedgerRegistration } from "@idhazh/ledger-file-writer";
import { z } from "zod";
import { IllustratorError, modelIdSchema } from "./declare-batch";

export const hostHandoff = "backend/var/article-illustrator/hosts";
export const hostReceipt = "fingerprint.json";
export const hostParquet = "fingerprint.parquet";
const hostContract = { schema: HostHardwareRowSchema, schemaVersion: HOST_HARDWARE_VERSION };
const jobSchema = z.enum(["prepare", "render", "report"]);
type Job = z.infer<typeof jobSchema>;

export function readHostRun(env: NodeJS.ProcessEnv) {
  const date = AccountingDaySchema.parse(env.ILLUSTRATOR_ACCOUNTING_DAY);
  const id = z.string().regex(/^[1-9]\d*$/).parse(env.GITHUB_RUN_ID);
  const attempt = Number(z.string().regex(/^[1-9]\d*$/).parse(env.GITHUB_RUN_ATTEMPT));
  const revision = CommitShaSchema.parse(env.GITHUB_SHA);
  return { date, id, attempt: WriterIdentitySchema.shape.attempt.parse(attempt), revision };
}
type HostRun = ReturnType<typeof readHostRun>;

export function hostScope(run: HostRun, job: Job, model?: string) {
  const task = job === "render" ? `render-${modelIdSchema.parse(model)}` : job;
  const writer = WriterIdentitySchema.parse({
    run_id: `${run.date}-${run.id}`, attempt: run.attempt, pipeline_name: "article-illustrator",
    job, task_name: task, shard: 0, git_sha: run.revision, producer: HOST_FINGERPRINT_PRODUCER,
  });
  return { date: run.date, task, writer, artifact: `article-illustrator-host-${run.attempt}-${task}` };
}
export type HostScope = ReturnType<typeof hostScope>;

export function readHostScope(env: NodeJS.ProcessEnv) {
  return hostScope(readHostRun(env), jobSchema.parse(env.GITHUB_JOB), env.HOST_MODEL_ID);
}

export function hostDayPath(date: string, registration: LedgerRegistration) {
  if (registration.lifecycle_status !== "active" || registration.name !== "host-fingerprint") {
    throw new IllustratorError("The host-fingerprint ledger is not active.");
  }
  return `raw/${registration.prefix.join("/")}/${date.replaceAll("-", "/")}`;
}

export function readHostReceipt(raw: unknown, scope: HostScope, registration: LedgerRegistration) {
  const response = FingerprintWrittenSchema.parse(raw);
  const file = response.files[0];
  if (file === undefined || file.covers !== scope.date || file.row_count !== 1 ||
      file.path !== `${hostDayPath(scope.date, registration)}/${file.file_id}.parquet`) {
    throw new IllustratorError(`Unexpected host fingerprint receipt for ${scope.task}.`);
  }
  return { response, file };
}

export async function verifyHostOutput(
  raw: unknown, root: string, scope: HostScope, registration: LedgerRegistration, transported = false,
) {
  const { response, file } = readHostReceipt(raw, scope, registration);
  const path = await regularLedgerPath(root, transported ? hostParquet : file.path, "file",
    () => new IllustratorError(`Invalid host fingerprint file for ${scope.task}.`));
  const bytes = await readFile(path);
  const checked = await verifyPrivateRawFile(bytes, file.file_id, registration, scope.date, hostContract);
  if (!isDeepStrictEqual(checked.receipt, file) || !isDeepStrictEqual(checked.envelope.identity, scope.writer) ||
      checked.envelope.writer !== "idhazh_typescript.ledger.parquet" ||
      !isDeepStrictEqual(checked.rows.map(({ row }) => row), [response.row])) {
    throw new IllustratorError(`Host fingerprint does not match the original capture for ${scope.task}.`);
  }
  return {
    bytes, response,
    file: { source_path: file.path, target_path: `state/${file.path}`, sha256: createHash("sha256").update(bytes).digest("hex") },
  };
}
