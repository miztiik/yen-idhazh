/** Cache verified text vectors by content address without storing cluster state. */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Sha256Schema } from "@idhazh/common-contracts";
import { z } from "zod";
import type { EncoderIdentity } from "../../text-encoder/src/declare-encoder-contracts";

const CACHE_FORMAT_VERSION = "2026-12-11" as const; // Wire stamp isolating vector-cache entry and index format.
const RENAME_RETRY_DELAYS_MS = [5, 15, 30] as const; // Bounded Windows file-handle release backoff on atomic rename.

export type VectorRole = "full" | "title";

const VectorCacheEntrySchema = z.strictObject({
  version: z.literal(CACHE_FORMAT_VERSION),
  key: Sha256Schema,
  dimensions: z.int().positive(),
  vector: z.array(z.number().finite()),
}).refine(entry => entry.vector.length === entry.dimensions && entry.vector.some(value => value !== 0));

const VectorCacheIndexSchema = z.strictObject({
  version: z.literal(CACHE_FORMAT_VERSION),
  keys: z.array(Sha256Schema),
});

const directoryLocks = new Map<string, Promise<void>>();

async function withCacheLock<T>(cacheDir: string, task: () => Promise<T>): Promise<T> {
  const normalized = resolve(cacheDir);
  const previous = directoryLocks.get(normalized) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>(done => { release = done; });
  const queued = previous.then(() => gate);
  directoryLocks.set(normalized, queued);
  await previous;
  try {
    return await task();
  } finally {
    release();
    if (directoryLocks.get(normalized) === queued) directoryLocks.delete(normalized);
  }
}

export function deriveVectorCacheKey(encoder: EncoderIdentity, role: VectorRole, text: string): string {
  const tuple = JSON.stringify([
    CACHE_FORMAT_VERSION,
    encoder.model_id,
    encoder.revision,
    encoder.preset_sha256,
    encoder.runtime,
    encoder.dimensions,
    encoder.max_tokens,
    role,
    text,
  ]);
  return createHash("sha256").update(tuple).digest("hex");
}

export function vectorCacheEntryPath(cacheDir: string, key: string): string {
  const verified = Sha256Schema.parse(key);
  return join(cacheDir, "entries", `${verified}.json`);
}

export function vectorCacheIndexPath(cacheDir: string): string {
  return join(cacheDir, "index.json");
}

function isRetryableRenameError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === "EPERM" || code === "EACCES" || code === "EBUSY";
}

async function readValidEntry(
  cacheDir: string,
  key: string,
  expectedDimensions: number,
): Promise<readonly number[] | null> {
  const path = vectorCacheEntryPath(cacheDir, key);
  try {
    const parsed = VectorCacheEntrySchema.parse(JSON.parse(await readFile(path, "utf8")));
    if (parsed.key !== key || parsed.dimensions !== expectedDimensions) {
      await rm(path, { force: true }).catch(() => {});
      return null;
    }
    return parsed.vector;
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code !== "ENOENT") {
      await rm(path, { force: true }).catch(() => {});
    }
    return null;
  }
}

async function readValidIndex(cacheDir: string, maxEntries: number): Promise<string[]> {
  try {
    const parsed = VectorCacheIndexSchema.parse(JSON.parse(await readFile(vectorCacheIndexPath(cacheDir), "utf8")));
    if (parsed.keys.length > maxEntries * 2) return [];
    const seen = new Set<string>();
    const deduplicated: string[] = [];
    for (let idx = parsed.keys.length - 1; idx >= 0; idx--) {
      const key = parsed.keys[idx]!;
      if (!seen.has(key)) {
        seen.add(key);
        deduplicated.push(key);
      }
    }
    return deduplicated.reverse();
  } catch {
    return [];
  }
}

async function writeAtomicJson(targetPath: string, payload: unknown, allowExistingValid?: () => Promise<boolean>) {
  const tempPath = `${targetPath}.tmp-${process.pid}-${randomUUID()}`;
  try {
    await writeFile(tempPath, JSON.stringify(payload), { encoding: "utf8", flag: "wx" });
    for (let attempt = 0; ; attempt++) {
      try {
        await rename(tempPath, targetPath);
        return;
      } catch (error) {
        if (allowExistingValid && await allowExistingValid()) return;
        const delay = RENAME_RETRY_DELAYS_MS[attempt];
        if (delay === undefined || !isRetryableRenameError(error)) throw error;
        await Bun.sleep(delay);
      }
    }
  } finally {
    await rm(tempPath, { force: true }).catch(() => {});
  }
}

export async function readStoryVectorCache(
  cacheDir: string | undefined,
  maxEntries: number,
  encoder: EncoderIdentity,
  keys: readonly string[],
): Promise<Map<string, readonly number[]>> {
  const hits = new Map<string, readonly number[]>();
  if (!cacheDir || maxEntries <= 0 || keys.length === 0) return hits;
  try {
    return await withCacheLock(cacheDir, async () => {
      const indexed = new Set(await readValidIndex(cacheDir, maxEntries));
      if (indexed.size === 0) return hits;
      const uniqueKeys = new Set(keys);
      for (const key of uniqueKeys) {
        if (!indexed.has(key)) continue;
        const vector = await readValidEntry(cacheDir, key, encoder.dimensions);
        if (vector !== null) hits.set(key, vector);
      }
      return hits;
    });
  } catch {
    return hits;
  }
}

export async function writeStoryVectorCache(
  cacheDir: string | undefined,
  maxEntries: number,
  encoder: EncoderIdentity,
  touchedHitKeys: readonly string[],
  newVectors: ReadonlyMap<string, readonly number[]>,
): Promise<void> {
  if (!cacheDir || maxEntries <= 0 || (touchedHitKeys.length === 0 && newVectors.size === 0)) return;
  try {
    await withCacheLock(cacheDir, async () => {
      await mkdir(join(cacheDir, "entries"), { recursive: true });
      const current = await readValidIndex(cacheDir, maxEntries);
      const recentOrder: string[] = [];
      for (const key of touchedHitKeys) recentOrder.push(key);
      for (const key of newVectors.keys()) recentOrder.push(key);

      const seenRecent = new Set<string>();
      const tailReversed: string[] = [];
      for (let idx = recentOrder.length - 1; idx >= 0; idx--) {
        const key = recentOrder[idx]!;
        if (!seenRecent.has(key)) {
          seenRecent.add(key);
          tailReversed.push(key);
        }
      }
      const merged = [
        ...current.filter(key => !seenRecent.has(key)),
        ...tailReversed.reverse(),
      ];
      const kept = merged.slice(-maxEntries);
      const evicted = merged.slice(0, merged.length - kept.length);
      const keptSet = new Set(kept);

      for (const [key, vector] of newVectors) {
        if (!keptSet.has(key)) continue;
        const entry = VectorCacheEntrySchema.parse({
          version: CACHE_FORMAT_VERSION,
          key,
          dimensions: encoder.dimensions,
          vector: Array.from(vector),
        });
        await writeAtomicJson(
          vectorCacheEntryPath(cacheDir, key),
          entry,
          async () => (await readValidEntry(cacheDir, key, encoder.dimensions)) !== null,
        );
      }

      const indexPayload = VectorCacheIndexSchema.parse({ version: CACHE_FORMAT_VERSION, keys: kept });
      await writeAtomicJson(vectorCacheIndexPath(cacheDir), indexPayload);

      for (const key of evicted) {
        await rm(vectorCacheEntryPath(cacheDir, key), { force: true }).catch(() => {});
      }
    });
  } catch {
    // Cache persistence failures degrade to uncached execution rather than failing the request.
  }
}
