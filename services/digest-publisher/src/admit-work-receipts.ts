/** Which sealed Work receipts from one run's archives may be delivered, and which shard must be refused? */
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { WriterIdentity } from "@idhazh/common-contracts";
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import {
  WORK_RECEIPTS_MANIFEST_FILE, WorkReceiptsManifestSchema,
} from "@idhazh/common-contracts/schemas/work-receipts-manifest";
import { deriveWorkReceipt } from "./derive-work-receipt-scopes";
import { readRetainedArchive } from "./read-retained-archive";
import { checkWorkScopes, validateReceipts, validateScopes } from "./verify-work-receipts";
import type { WorkDeliveryReceipt, WorkWriteScope } from "./verify-work-receipts";

/** Digest-verified receipts archives by shard; `unavailable` means the run's receipts could not be fetched. */
export type WorkReceiptArchives = { archives: ReadonlyMap<number, Uint8Array>; unavailable: boolean };
/** One Work run's receipts with the authenticated identity they must carry, whichever source admitted them. */
export type WorkEvidenceSource = {
  receipts: WorkReceiptArchives;
  run: { runId: string; attempt: number; date: string };
  /** The commit the Work run executed: the writers' git_sha and the add-only baseline commit. */
  revision: string;
};
export type AdmittedWorkFile = { path: string; bytes: Uint8Array; sha256: string };
export type AdmittedWorkShard = { shard: number; files: AdmittedWorkFile[]; scopes: WorkWriteScope[] };

/**
 * Admits each shard on its own: a shard that fails any check lands nothing and is reported by number.
 * Directories, writers and member names are recomputed; the archive supplies only file ids and hashes.
 */
export async function admitWorkReceipts(input: {
  archives: ReadonlyMap<number, Uint8Array>;
  catalog: LedgerCatalog;
  date: string;
  writerFor: (shard: number) => WriterIdentity;
  limits: { maxExpandedBytes: number; maxFileBytes: number; maxMembers: number };
  signal: AbortSignal;
}): Promise<{ shards: AdmittedWorkShard[]; refused: number[] }> {
  const shards: AdmittedWorkShard[] = [];
  const refused: number[] = [];
  let remainingBytes = input.limits.maxExpandedBytes;
  let remainingMembers = input.limits.maxMembers;
  for (const [shard, archive] of [...input.archives].sort(([left], [right]) => left - right)) {
    input.signal.throwIfAborted();
    try {
      const read = await readRetainedArchive(archive, {
        maxExpandedBytes: remainingBytes, maxFileBytes: input.limits.maxFileBytes, maxMembers: remainingMembers,
      }, undefined, input.signal);
      remainingBytes -= read.expandedBytes;
      remainingMembers -= read.members;
      const writer = input.writerFor(shard);
      const manifestBytes = read.files.get(WORK_RECEIPTS_MANIFEST_FILE);
      if (manifestBytes === undefined) throw new Error("Work receipts archive has no manifest");
      const manifest = WorkReceiptsManifestSchema.parse(
        JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(manifestBytes)),
      );
      if (manifest.date !== input.date || !isDeepStrictEqual(manifest.writer, writer)) {
        throw new Error("Work receipts manifest names another run, shard or day");
      }
      const named = new Set<string>([WORK_RECEIPTS_MANIFEST_FILE]);
      const files: AdmittedWorkFile[] = [];
      const scopes: WorkWriteScope[] = [];
      const receipts: WorkDeliveryReceipt[] = [];
      for (const entry of manifest.files) {
        const derived = deriveWorkReceipt({
          catalog: input.catalog, date: input.date, writer, entry: { scope: entry.scope, fileId: entry.file_id },
        });
        const bytes = read.files.get(derived.member);
        if (bytes === undefined) throw new Error("Work receipts archive lacks a file its manifest names");
        if (createHash("sha256").update(bytes).digest("hex") !== entry.sha256) {
          throw new Error("Work receipt bytes disagree with their SHA-256");
        }
        named.add(derived.member);
        scopes.push(derived.scope);
        receipts.push({ ...derived.receipt, fileSha256: entry.sha256 });
        files.push({ path: derived.receipt.targetPath, bytes, sha256: entry.sha256 });
      }
      if (read.files.size !== named.size) throw new Error("Work receipts archive holds a member its manifest does not name");
      const checked = validateScopes(scopes, writer);
      checkWorkScopes(validateReceipts(receipts, writer, input.date), checked);
      shards.push({ shard, files, scopes: checked });
    } catch {
      input.signal.throwIfAborted();
      refused.push(shard);
    }
  }
  return { shards, refused };
}
