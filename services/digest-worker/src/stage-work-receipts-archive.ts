/** How does one Work shard stage its sealed receipts for upload as one flat archive? */
import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { WriterIdentity } from "@idhazh/common-contracts";
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import {
  WORK_RECEIPTS_MANIFEST_FILE, WORK_RECEIPTS_MANIFEST_VERSION, WORK_TRACE_SCOPE, WorkReceiptsManifestSchema,
} from "@idhazh/common-contracts/schemas/work-receipts-manifest";
import { regularLedgerPath } from "@idhazh/ledger-file-writer";
import { deriveWorkReceipt, WORK_RECEIPT_ROOTS } from "../../digest-publisher/src/derive-work-receipt-scopes";
import type { WorkDeliveryReceipt } from "../../digest-publisher/src/verify-work-receipts";

/** Writes the manifest and every named file, flat, into a fresh directory; each file must be exactly what its entry derives. */
export async function stageWorkReceiptsArchive(input: {
  catalog: LedgerCatalog;
  date: string;
  writer: WriterIdentity;
  roots: Readonly<Record<keyof typeof WORK_RECEIPT_ROOTS, string>>;
  directory: string;
  receipts: readonly WorkDeliveryReceipt[];
}): Promise<{ directory: string; members: string[] }> {
  if (input.receipts.length === 0) throw new Error("A Work receipts archive needs at least one receipt");
  const staged = await Promise.all(input.receipts.map(async receipt => {
    const fileId = receipt.scope === WORK_TRACE_SCOPE ? null : basename(receipt.targetPath, ".parquet");
    const derived = deriveWorkReceipt({
      catalog: input.catalog, date: input.date, writer: input.writer, entry: { scope: receipt.scope, fileId },
    });
    if (!isDeepStrictEqual({ ...derived.receipt, fileSha256: receipt.fileSha256 }, receipt)) {
      throw new Error(`Work receipt does not derive from its manifest entry: ${receipt.scope}`);
    }
    const [rootName, ...relative] = derived.receipt.sourcePath.split("/");
    const root = input.roots[rootName as keyof typeof WORK_RECEIPT_ROOTS];
    if (root === undefined) throw new Error(`Work receipt names an unknown root: ${receipt.scope}`);
    const source = await regularLedgerPath(root, relative.join("/"), "file",
      () => new Error(`Work receipt does not name a private file: ${receipt.scope}`));
    const bytes = await readFile(source);
    if (createHash("sha256").update(bytes).digest("hex") !== receipt.fileSha256) {
      throw new Error(`Work receipt bytes disagree with their SHA-256: ${receipt.scope}`);
    }
    return { bytes, member: derived.member, entry: { scope: receipt.scope, file_id: fileId, sha256: receipt.fileSha256 } };
  }));
  const manifest = WorkReceiptsManifestSchema.parse({
    version: WORK_RECEIPTS_MANIFEST_VERSION, date: input.date, writer: input.writer,
    files: staged.map(file => file.entry),
  });
  await rm(input.directory, { recursive: true, force: true });
  await mkdir(input.directory, { mode: 0o700 });
  for (const file of staged) await writeFile(join(input.directory, file.member), file.bytes, { flag: "wx", mode: 0o600 });
  await writeFile(join(input.directory, WORK_RECEIPTS_MANIFEST_FILE), JSON.stringify(manifest), { flag: "wx", mode: 0o600 });
  return { directory: input.directory, members: [...staged.map(file => file.member), WORK_RECEIPTS_MANIFEST_FILE] };
}
