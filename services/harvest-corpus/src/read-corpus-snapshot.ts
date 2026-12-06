/** Verify only the manifest and content-addressed parts named by one corpus snapshot. */
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { join } from "node:path";
import { CorpusFault, CorpusRowSchema, CorpusSnapshotSchema } from "./declare-corpus-contracts";
import type { CorpusRow, CorpusSnapshot } from "./declare-corpus-contracts";
import type { CorpusSettings } from "./load-corpus-settings";

export const hashBytes = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
export type VerifiedPart = { sha256: string; rows: CorpusRow[]; bytes: Uint8Array };
export type VerifiedCorpus = { snapshot: CorpusSnapshot; manifestSha256: string; parts: VerifiedPart[] };

export async function readBoundedFile(
  path: string, limit: number, signal: AbortSignal, code: "invalid_snapshot" | "snapshot_limit",
): Promise<Uint8Array> {
  signal.throwIfAborted();
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new CorpusFault("invalid_snapshot");
  if (stat.size > limit) throw new CorpusFault(code);
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const bytes = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < bytes.byteLength) {
      signal.throwIfAborted();
      const result = await handle.read(bytes, length, bytes.byteLength - length, null);
      if (result.bytesRead === 0) break;
      length += result.bytesRead;
    }
    if (length !== stat.size || (await handle.stat()).size !== stat.size) throw new CorpusFault(code);
    return bytes.subarray(0, length);
  } finally { await handle.close(); }
}

export async function readCorpusSnapshot(
  root: string, settings: CorpusSettings, signal: AbortSignal,
): Promise<VerifiedCorpus> {
  try {
    const manifest = await readBoundedFile(join(root, "corpus.meta.json"), settings.max_snapshot_bytes, signal, "snapshot_limit");
    const snapshot = CorpusSnapshotSchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(manifest)));
    let totalBytes = manifest.byteLength;
    const parts: VerifiedPart[] = [];
    const keys = new Set<string>();
    const names = new Set<string>();
    if (snapshot.parts.length > 0) {
      const active = await lstat(join(root, "active"));
      if (!active.isDirectory() || active.isSymbolicLink()) throw new CorpusFault("invalid_snapshot");
    }
    for (const part of snapshot.parts) {
      signal.throwIfAborted();
      if (names.has(part.sha256)) throw new CorpusFault("invalid_snapshot");
      if (part.bytes > settings.max_part_bytes) throw new CorpusFault("snapshot_limit");
      names.add(part.sha256);
      totalBytes += part.bytes;
      if (totalBytes > settings.max_snapshot_bytes) throw new CorpusFault("snapshot_limit");
      const bytes = await readBoundedFile(join(root, "active", `${part.sha256}.jsonl`), part.bytes, signal, "invalid_snapshot");
      if (bytes.byteLength !== part.bytes || hashBytes(bytes) !== part.sha256) throw new CorpusFault("invalid_snapshot");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (!text.endsWith("\n") || text.includes("\r")) throw new CorpusFault("invalid_snapshot");
      const rows = text.slice(0, -1).split("\n").map(line => CorpusRowSchema.parse(JSON.parse(line)));
      if (rows.length !== part.rows) throw new CorpusFault("invalid_snapshot");
      for (const row of rows) {
        if (keys.has(row.url_key)) throw new CorpusFault("invalid_snapshot");
        keys.add(row.url_key);
      }
      parts.push({ sha256: part.sha256, rows, bytes });
    }
    if (keys.size !== snapshot.rows || snapshot.evicted_keys_this_month.some(key => keys.has(key))) {
      throw new CorpusFault("invalid_snapshot");
    }
    return { snapshot, manifestSha256: hashBytes(manifest), parts };
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    if (error instanceof CorpusFault) throw error;
    throw new CorpusFault("invalid_snapshot");
  }
}
