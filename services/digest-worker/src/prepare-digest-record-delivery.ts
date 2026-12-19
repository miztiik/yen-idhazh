/** How does Record prove its completed ledger files before native delivery? */
import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { WriterIdentitySchema } from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { EvalRowSchema, EVAL_ROW_VERSION } from "@idhazh/common-contracts/schemas/eval-row";
import { ItemHealthRowSchema, ITEM_HEALTH_ROW_VERSION } from "@idhazh/common-contracts/schemas/item-health-row";
import { VisualAttemptRowSchema, VISUAL_ATTEMPT_ROW_VERSION } from "@idhazh/common-contracts/schemas/visual-attempt-row";
import { PersistedLedgerFileSchema, verifyPrivateRawFile } from "@idhazh/ledger-file-writer";
import type { LedgerRegistration, PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import { z } from "zod";
import { digestVisualAttemptProducer } from "./record-digest-visual-attempt";

const DIGEST_RECORD_DELIVERY_LEDGERS = ["item-health", "summary-quality-evals", "visual-design-attempts"] as const;
const RECORD_PRODUCER = "stages.record";
const GitObjectIdSchema = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
const DateSchema = z.iso.date();
const ShardSchema = z.int().nonnegative();
const Sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);

const DeliveryPathSchema = z.string().min(1).refine(value => {
  const parts = value.split("/");
  return value === parts.join("/")
    && !value.startsWith("/")
    && !value.includes("\\")
    && !value.includes(":")
    && !/[\u0000-\u001f\u007f]/.test(value)
    && !/[?*[\]!^]/.test(value)
    && parts.every(part => part !== "" && part !== "." && part !== ".." && part.toLowerCase() !== ".git");
}, "Expected a canonical native delivery path");

const DeliveryFileSchema = z.strictObject({
  source_path: DeliveryPathSchema,
  target_path: DeliveryPathSchema,
});

const VerifiedFileSchema = DeliveryFileSchema.extend({
  sha256: Sha256Schema,
});

export type DigestRecordDeliveryFile = z.infer<typeof DeliveryFileSchema>;
export type DigestRecordVerifiedFile = z.infer<typeof VerifiedFileSchema>;
export type DigestRecordCompletedFile = {
  source_path: string;
  target_path: string;
  receipt: PersistedLedgerFile;
  file_sha256: string;
  writer: WriterIdentity;
  date: string;
  shard: number;
  row_count: number;
  visual_id?: string;
};

export type DigestRecordDeliveryPlan = {
  files: DigestRecordDeliveryFile[];
  permittedPaths: string[];
  verifiedBatch: {
    base_commit: string;
    files: DigestRecordVerifiedFile[];
  };
  completedFiles: DigestRecordCompletedFile[];
};

type DigestLedgerName = typeof DIGEST_RECORD_DELIVERY_LEDGERS[number];

function registrationFor(catalog: LedgerCatalog, name: DigestLedgerName): LedgerRegistration {
  const matches = catalog.families.flatMap(family =>
    family.ledgers.filter(entry => entry.name === name).map(entry => ({ family, entry })),
  );
  const match = matches[0];
  if (matches.length !== 1 || match === undefined || match.entry.grain !== "raw-and-compact") {
    throw new Error(`Digest Record delivery requires one registered raw-and-compact ledger ${name}`);
  }
  return {
    name,
    family: match.family.name,
    grain: "raw-and-compact",
    lifecycle_status: match.family.lifecycle_status,
    prefix: match.entry.prefix.split("/"),
  };
}

function expectedRecordWriter(writer: WriterIdentity, shard: number): WriterIdentity {
  const parsed = WriterIdentitySchema.parse(writer);
  if (
    parsed.pipeline_name !== "digest"
    || parsed.task_name !== "work"
    || parsed.job !== "work"
    || parsed.shard !== shard
  ) {
    throw new Error("Digest Record delivery writer differs from the Work shard");
  }
  return WriterIdentitySchema.parse({ ...parsed, producer: RECORD_PRODUCER });
}

function isWithinRoot(root: string, path: string): boolean {
  const pathFromRoot = relative(root, path);
  return pathFromRoot === "" || (!isAbsolute(pathFromRoot) && pathFromRoot !== ".."
    && !pathFromRoot.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`));
}

async function readReceiptBytes(stateRoot: string, path: string): Promise<Uint8Array> {
  const root = resolve(stateRoot);
  const actualRoot = await realpath(root);
  const filePath = resolve(root, ...path.split("/"));
  if (!isWithinRoot(root, filePath)) throw new Error("Digest Record receipt escapes its state root");

  const info = await lstat(filePath);
  if (!info.isFile() || info.isSymbolicLink()) {
    throw new Error("Digest Record receipt is not a regular file");
  }
  const actualFile = await realpath(filePath);
  if (!isWithinRoot(actualRoot, actualFile)) {
    throw new Error("Digest Record receipt resolves outside its state root");
  }
  return readFile(filePath);
}

async function verifyLedgerFile(input: {
  bytes: Uint8Array;
  fileId: string;
  name: DigestLedgerName;
  registration: LedgerRegistration;
  date: string;
}) {
  if (input.name === "visual-design-attempts") {
    const checked = await verifyPrivateRawFile(
      input.bytes, input.fileId, input.registration, input.date,
      { schema: VisualAttemptRowSchema, schemaVersion: VISUAL_ATTEMPT_ROW_VERSION },
    );
    const row = checked.rows[0]?.row;
    if (checked.rows.length !== 1 || row?.visual_id == null
      || row.date !== input.date || row.run_id !== checked.envelope.identity.run_id) {
      throw new Error("Digest visual attempt file must contain one identified decision");
    }
    return {
      receipt: checked.receipt, writer: checked.envelope.identity,
      rowCount: checked.rows.length, producer: digestVisualAttemptProducer(row.visual_id),
      visualId: row.visual_id,
    };
  }
  if (input.name === "item-health") {
    const checked = await verifyPrivateRawFile(
      input.bytes,
      input.fileId,
      input.registration,
      input.date,
      { schema: ItemHealthRowSchema, schemaVersion: ITEM_HEALTH_ROW_VERSION },
    );
    return {
      receipt: checked.receipt,
      writer: checked.envelope.identity,
      rowCount: checked.rows.length,
      producer: RECORD_PRODUCER,
    };
  }
  const checked = await verifyPrivateRawFile(
    input.bytes,
    input.fileId,
    input.registration,
    input.date,
    { schema: EvalRowSchema, schemaVersion: EVAL_ROW_VERSION },
  );
  return {
    receipt: checked.receipt,
    writer: checked.envelope.identity,
    rowCount: checked.rows.length,
    producer: RECORD_PRODUCER,
  };
}

export async function verifyDigestRecordFiles(input: {
  stateRoot: string;
  catalog: LedgerCatalog;
  writer: WriterIdentity;
  date: string;
  shard: number;
  receipts: readonly PersistedLedgerFile[];
}): Promise<Omit<DigestRecordDeliveryPlan, "verifiedBatch"> & { verifiedFiles: DigestRecordVerifiedFile[] }> {
  const date = DateSchema.parse(input.date);
  const shard = ShardSchema.parse(input.shard);
  const writer = expectedRecordWriter(input.writer, shard);
  if (input.receipts.length === 0) {
    throw new Error("Digest Record delivery requires at least one persisted ledger receipt");
  }

  const registrations = new Map(
    DIGEST_RECORD_DELIVERY_LEDGERS.map(name => [name, registrationFor(input.catalog, name)]),
  );
  const files: DigestRecordDeliveryFile[] = [];
  const verifiedFiles: DigestRecordVerifiedFile[] = [];
  const completedFiles: DigestRecordCompletedFile[] = [];
  const permittedPaths = new Set<string>();
  const seenPaths = new Set<string>();
  const seenIds = new Set<string>();

  for (const rawReceipt of input.receipts) {
    const receipt = PersistedLedgerFileSchema.parse(rawReceipt);
    if (seenPaths.has(receipt.path) || seenIds.has(receipt.file_id)) {
      throw new Error("Digest Record delivery contains duplicate receipt identity");
    }
    seenPaths.add(receipt.path);
    seenIds.add(receipt.file_id);
    if (receipt.covers !== date) {
      throw new Error(`Digest Record receipt covers ${receipt.covers}, expected ${date}`);
    }

    const ledgerName = DIGEST_RECORD_DELIVERY_LEDGERS.find(name =>
      receipt.path.startsWith(`raw/${registrations.get(name)!.prefix.join("/")}/`),
    );
    if (ledgerName === undefined) {
      throw new Error("Digest Record receipt is outside its registered delivery ledgers");
    }

    const registration = registrations.get(ledgerName)!;
    const sourcePath = DeliveryPathSchema.parse(receipt.path);
    const targetPath = DeliveryPathSchema.parse(`state/${sourcePath}`);
    const file = DeliveryFileSchema.parse({ source_path: sourcePath, target_path: targetPath });
    const bytes = await readReceiptBytes(input.stateRoot, receipt.path);
    const checked = await verifyLedgerFile({
      bytes,
      fileId: receipt.file_id,
      name: ledgerName,
      registration,
      date,
    });
    const expectedWriter = WriterIdentitySchema.parse({ ...writer, producer: checked.producer });
    if (
      !isDeepStrictEqual(checked.receipt, receipt)
      || !isDeepStrictEqual(checked.writer, expectedWriter)
      || checked.rowCount !== receipt.row_count
    ) {
      throw new Error("Digest Record receipt does not match its verified file, writer or row count");
    }

    const fileSha256 = createHash("sha256").update(bytes).digest("hex");
    files.push(file);
    verifiedFiles.push(VerifiedFileSchema.parse({
      ...file,
      sha256: fileSha256,
    }));
    completedFiles.push({
      ...file,
      receipt,
      file_sha256: fileSha256,
      writer: expectedWriter,
      date,
      shard,
      row_count: checked.rowCount,
      ...("visualId" in checked ? { visual_id: checked.visualId } : {}),
    });
    permittedPaths.add(`state/raw/${registration.prefix.join("/")}`);
  }

  return {
    files,
    permittedPaths: [...permittedPaths].sort(),
    verifiedFiles,
    completedFiles,
  };
}

export async function prepareDigestRecordDelivery(input: Parameters<typeof verifyDigestRecordFiles>[0] & {
  baseCommit: string;
}): Promise<DigestRecordDeliveryPlan> {
  const baseCommit = GitObjectIdSchema.parse(input.baseCommit);
  const { verifiedFiles, ...result } = await verifyDigestRecordFiles(input);
  return { ...result, verifiedBatch: { base_commit: baseCommit, files: verifiedFiles } };
}
