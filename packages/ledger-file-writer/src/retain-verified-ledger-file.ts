/** Retain exact bytes and verify the saved ledger file before its private source is removed. */
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { writeAtomically } from "./atomic-file";
import { PersistedLedgerFileSchema } from "./ledger-file-receipt";
import type { PersistedLedgerFile } from "./ledger-types";
import { isMissingLedgerPath, regularLedgerPath } from "./regular-ledger-path";

export async function retainVerifiedLedgerFile(input: {
  stateRoot: string;
  outputRoot: string;
  receipt: PersistedLedgerFile;
  verify: (outputRoot: string) => Promise<unknown>;
}) {
  const receipt = PersistedLedgerFileSchema.parse(input.receipt);
  const source = await regularLedgerPath(input.stateRoot, receipt.path, "file",
    () => new Error("Machine receipt is not a regular file beneath its state root"));
  const bytes = await readFile(source);
  await mkdir(input.outputRoot, { recursive: true });
  const rootInfo = await lstat(input.outputRoot);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error("Machine output root is not a regular directory");
  let directory = input.outputRoot;
  const parts = receipt.path.split("/");
  for (const part of parts.slice(0, -1)) {
    directory = join(directory, part);
    await mkdir(directory, { recursive: true });
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("Machine receipt directory is not regular");
  }
  const destination = join(directory, parts[parts.length - 1]!);
  let existing: Buffer | undefined;
  try {
    const path = await regularLedgerPath(input.outputRoot, receipt.path, "file",
      () => new Error("Retained machine receipt is not a regular file"));
    existing = await readFile(path);
  } catch (error) {
    if (!isMissingLedgerPath(error)) throw error;
  }
  if (existing !== undefined && !existing.equals(bytes)) {
    throw new Error("Retained machine receipt differs from the verified file");
  }
  const created = existing === undefined;
  if (created) await writeAtomically(destination, bytes);
  try {
    await input.verify(input.outputRoot);
    const retained = await regularLedgerPath(input.outputRoot, receipt.path, "file",
      () => new Error("Retained machine receipt is not a regular file"));
    const saved = await readFile(retained);
    if (!saved.equals(bytes)) throw new Error("Retained machine receipt changed during verification");
    return {
      source_path: receipt.path,
      target_path: `state/${receipt.path}`,
      receipt,
      file_sha256: createHash("sha256").update(saved).digest("hex"),
      row_count: receipt.row_count,
    };
  } catch (error) {
    if (created) {
      try { await unlink(destination); }
      catch (cleanup) {
        if (!isMissingLedgerPath(cleanup)) throw new AggregateError([error, cleanup], "Unverified ledger file cleanup failed");
      }
    }
    throw error;
  }
}
