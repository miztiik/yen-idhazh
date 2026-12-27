/** Is one release manifest, and every asset it names, intact? */
import { createWriteStream } from "node:fs";
import { rename, rm } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import type { ReleaseAsset, ReleaseStore } from "./call-release-assets";
import {
  retireLegacyConsumedFacts, SnapshotManifestSchema, type SnapshotAsset, type SnapshotManifest,
} from "./declare-state-contracts";

export type BrokenReason = "MANIFEST_UNREADABLE" | "ASSET_MISSING" | "ASSET_CHANGED";

/** The release holds a snapshot that cannot be used; loading moves back to the one before it. */
export class BrokenSnapshotError extends Error {
  constructor(readonly reason: BrokenReason, detail: string) {
    super(`${reason}: ${detail}`);
    this.name = "BrokenSnapshotError";
  }
}

// A manifest at its asset limit is under 200 KiB.
const MAX_MANIFEST_BYTES = 1024 * 1024;

const sha256Of = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

/** Does the release's listing agree that this asset holds exactly these bytes? */
export function listsBytes(listed: ReleaseAsset, sha256: string, bytes: number): boolean {
  return listed.state === "uploaded" && listed.size === bytes && (!listed.digest || listed.digest === `sha256:${sha256}`);
}

export async function readSnapshotManifest(
  store: ReleaseStore, listed: ReleaseAsset, snapshotId: string, signal: AbortSignal,
): Promise<SnapshotManifest> {
  const broken = (detail: string) => new BrokenSnapshotError("MANIFEST_UNREADABLE", detail);
  if (listed.size > MAX_MANIFEST_BYTES) throw broken("the manifest is too large");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of await store.openAsset(listed.id, signal)) {
    size += chunk.byteLength;
    if (size > MAX_MANIFEST_BYTES) throw broken("the manifest is too large");
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (!listsBytes(listed, sha256Of(bytes), bytes.byteLength)) throw broken("the download differs from the listing");
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw broken("the manifest is not JSON");
  }
  const manifest = SnapshotManifestSchema.safeParse(retireLegacyConsumedFacts(value));
  if (!manifest.success) throw broken("the manifest breaks its contract");
  if (manifest.data.snapshot_id !== snapshotId) throw broken("the manifest names another snapshot");
  if (manifest.data.integrity !== "valid") throw broken("the manifest is not marked valid");
  return manifest.data;
}

/** The listed asset behind each manifest entry, or a broken snapshot when one is gone or differs. */
export function findManifestAssets(
  manifest: SnapshotManifest, listed: readonly ReleaseAsset[],
): Map<string, ReleaseAsset> {
  const byName = new Map(listed.map(asset => [asset.name, asset]));
  return new Map(manifest.assets.map(asset => {
    const found = byName.get(asset.name);
    if (found === undefined || found.state !== "uploaded") {
      throw new BrokenSnapshotError("ASSET_MISSING", `${asset.kind} is not in the release`);
    }
    if (!listsBytes(found, asset.sha256, asset.bytes)) {
      throw new BrokenSnapshotError("ASSET_CHANGED", `${asset.kind} differs from the manifest`);
    }
    return [asset.name, found];
  }));
}

/** Writes the asset to `path` only when its bytes match the manifest. */
export async function downloadSnapshotAsset(
  store: ReleaseStore, listed: ReleaseAsset, expected: SnapshotAsset, path: string, signal: AbortSignal,
): Promise<void> {
  const partial = `${path}.partial`;
  const hasher = new Bun.CryptoHasher("sha256");
  let bytes = 0;
  const changed = () => new BrokenSnapshotError("ASSET_CHANGED", `${expected.kind} does not match its sha256`);
  try {
    await pipeline(
      await store.openAsset(listed.id, signal),
      async function* (source: AsyncIterable<Uint8Array>) {
        for await (const chunk of source) {
          bytes += chunk.byteLength;
          if (bytes > expected.bytes) throw changed();
          hasher.update(chunk);
          yield chunk;
        }
      },
      createWriteStream(partial),
      { signal },
    );
    if (bytes !== expected.bytes || hasher.digest("hex") !== expected.sha256) throw changed();
    await rename(partial, path);
  } finally {
    await rm(partial, { force: true });
  }
}
