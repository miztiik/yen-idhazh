/** Read a bounded set of ordinary local corpus files without walking the directory. */
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { join } from "node:path";
import { CORPUS_ACTIVE_DIRECTORY, CORPUS_MANIFEST_NAME } from "@idhazh/common-contracts/corpus-layout";
import { CorpusFault } from "./declare-corpus-contracts";
import { corpusStorageLimits } from "./load-corpus-settings";
import type { CorpusSettings } from "./load-corpus-settings";
import { readRollingCorpus } from "./read-rolling-corpus";

export { CORPUS_MANIFEST_NAME };

export async function readBoundedFile(
  path: string, limit: number, signal: AbortSignal, code: "invalid_snapshot" | "snapshot_limit" | "input_limit",
): Promise<Uint8Array> {
  signal.throwIfAborted();
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new CorpusFault("invalid_snapshot");
  if (stat.size > limit) throw new CorpusFault(code);
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const bytes = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < bytes.byteLength) {
      signal.throwIfAborted();
      const result = await handle.read(bytes, length, bytes.byteLength - length, null);
      if (result.bytesRead === 0) break;
      length += result.bytesRead;
    }
    const actual = await handle.stat();
    if (length !== stat.size || actual.size !== stat.size || actual.ino !== stat.ino ||
      actual.dev !== stat.dev || actual.mtimeMs !== stat.mtimeMs) throw new CorpusFault(code);
    return bytes.subarray(0, length);
  } finally { await handle.close(); }
}

export async function readCorpusSnapshot(
  root: string, settings: CorpusSettings, signal: AbortSignal, legacyManifest = CORPUS_MANIFEST_NAME,
) {
  if (legacyManifest.includes("/") || legacyManifest.includes("\\") || legacyManifest === "..") throw new CorpusFault("invalid_snapshot");
  return readRollingCorpus(async names => {
    const held = new Map<string, Uint8Array>();
    if (names.some(name => name.startsWith(`${CORPUS_ACTIVE_DIRECTORY}/`))) {
      try {
        const entry = await lstat(join(root, CORPUS_ACTIVE_DIRECTORY));
        if (!entry.isDirectory() || entry.isSymbolicLink()) throw new CorpusFault("invalid_snapshot");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    for (const name of names) {
      try {
        const path = join(root, name === CORPUS_MANIFEST_NAME ? legacyManifest : name);
        held.set(name, await readBoundedFile(path, settings.max_part_bytes, signal, "snapshot_limit"));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    return held;
  }, corpusStorageLimits(settings), signal);
}
