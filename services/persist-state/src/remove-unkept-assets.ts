/** Which release assets does no kept snapshot name, and may be deleted after a publish? */
import type { ReleaseStore } from "./call-release-assets";
import type { SnapshotManifest } from "./declare-state-contracts";
import { listSnapshotManifests } from "./list-snapshot-manifests";
import { readManifestAsset, readReleaseAsset } from "./name-state-assets";
import { BrokenSnapshotError, readSnapshotManifest } from "./verify-snapshot-manifest";

export async function removeUnkeptAssets(input: {
  store: ReleaseStore;
  signal: AbortSignal;
  keep: number;
  published: SnapshotManifest;
  base: SnapshotManifest | null;
}): Promise<{ deleted: number; failed: number }> {
  const { store, signal, base } = input;
  const release = await listSnapshotManifests(store, signal);
  // Another publisher got in after this commit, and its assets are not ours to judge.
  if (release.manifests[0]?.id !== input.published.snapshot_id) return { deleted: 0, failed: 0 };
  // Keep the new snapshot and the base it was built on; a broken head between them goes.
  const kept = base === null ? [input.published] : [input.published, base];
  for (const older of release.manifests.filter(manifest => base !== null && manifest.id < base.snapshot_id)) {
    if (kept.length >= input.keep) break;
    try {
      kept.push(await readSnapshotManifest(store, older.asset, older.id, signal));
    } catch (error) {
      if (!(error instanceof BrokenSnapshotError)) throw error;
    }
  }
  const keptIds = new Set(kept.map(manifest => manifest.snapshot_id));
  const keptNames = new Set(kept.flatMap(manifest => manifest.assets.map(asset => asset.name)));
  // Only snapshot names are deleted; anything else in the release is left alone.
  const unkept = release.assets.flatMap(asset => {
    const snapshotId = readManifestAsset(asset.name);
    if (snapshotId !== null) return keptIds.has(snapshotId) ? [] : [{ asset, manifest: true }];
    if (readReleaseAsset(asset.name) === null) return [];
    return keptNames.has(asset.name) && asset.state === "uploaded" ? [] : [{ asset, manifest: false }];
  });
  // Old manifests go first, so every manifest left in the release can still be loaded.
  unkept.sort((left, right) => Number(right.manifest) - Number(left.manifest));
  let deleted = 0;
  let failed = 0;
  for (const { asset } of unkept) {
    try {
      await store.deleteAsset(asset.id, signal);
      deleted += 1;
    } catch {
      failed += 1;
    }
  }
  return { deleted, failed };
}
