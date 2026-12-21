/** Retain and reopen each verified visual-attempt receipt independently of item sealing. */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { Sha256Schema } from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { PersistedLedgerFileSchema, regularLedgerPath, writeAtomically } from "@idhazh/ledger-file-writer";
import { z } from "zod";
import { verifyDigestRecordFiles } from "../src/prepare-digest-record-delivery";
import type { DigestRecordCompletedFile } from "../src/prepare-digest-record-delivery";
import { isMissingDigestMember } from "../src/read-digest-sealed-item";

const RECEIPT_PATH = "visual-attempt-receipts.json";
const RECEIPT_VERSION = "2026-12-19";
const EntrySchema = z.strictObject({
  visual_id: Sha256Schema, file_sha256: Sha256Schema, receipt: PersistedLedgerFileSchema,
});
const ManifestSchema = z.strictObject({
  version: z.literal(RECEIPT_VERSION), files: EntrySchema.array().nonempty(),
}).meta({
  version: RECEIPT_VERSION,
  readCompatibility: "Read only completed receipts from the current Work launch.",
  changelog: [{ version: RECEIPT_VERSION, change: "Retain completed visual attempts without waiting for Record." }],
});

async function readReceipts(directory: string) {
  try {
    const path = await regularLedgerPath(directory, RECEIPT_PATH, "file",
      () => new Error("Visual-attempt receipts must be a private regular file"));
    return ManifestSchema.parse(await Bun.file(path).json()).files;
  } catch (error) {
    if (isMissingDigestMember(error)) return [];
    throw error;
  }
}

export function retainWorkVisualAttempt(directory: string) {
  return async (file: DigestRecordCompletedFile) => {
    const entry = EntrySchema.parse({ visual_id: file.visual_id, file_sha256: file.file_sha256, receipt: file.receipt });
    const files = await readReceipts(directory);
    if (files.some(held => held.visual_id === entry.visual_id || held.receipt.path === entry.receipt.path)) {
      throw new Error("Duplicate completed visual attempt");
    }
    await mkdir(directory, { recursive: true });
    const manifest = ManifestSchema.parse({ version: RECEIPT_VERSION, files: [...files, entry] });
    await writeAtomically(join(directory, RECEIPT_PATH), Buffer.from(JSON.stringify(manifest)));
  };
}

export async function readRetainedWorkVisualAttempts(input: {
  performanceDirectory: string; stateRoot: string; catalog: LedgerCatalog; date: string; writer: WriterIdentity;
}) {
  const files = await readReceipts(input.performanceDirectory);
  if (!files.length) return [];
  const { completedFiles } = await verifyDigestRecordFiles({
    stateRoot: input.stateRoot, catalog: input.catalog, writer: input.writer, date: input.date, shard: input.writer.shard,
    receipts: files.map(file => file.receipt),
  });
  if (completedFiles.length !== files.length) throw new Error("Incomplete visual-attempt evidence");
  const byPath = new Map(files.map(file => [file.receipt.path, file] as const));
  for (const file of completedFiles) {
    const retained = byPath.get(file.source_path);
    if (file.visual_id === undefined || retained?.visual_id !== file.visual_id
      || retained.file_sha256 !== file.file_sha256) {
      throw new Error("Retained visual-attempt receipt differs from its verified bytes");
    }
  }
  return completedFiles;
}
