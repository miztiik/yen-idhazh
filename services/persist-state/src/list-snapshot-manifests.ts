/** Which manifests does the release hold, newest first? */
import type { ReleaseAsset, ReleaseStore } from "./call-release-assets";
import { readManifestAsset } from "./name-state-assets";

export type ListedManifest = Readonly<{ id: string; asset: ReleaseAsset }>;
export type ReleaseListing = Readonly<{ releaseId: number | null; assets: ReleaseAsset[]; manifests: ListedManifest[] }>;

export async function listSnapshotManifests(store: ReleaseStore, signal: AbortSignal): Promise<ReleaseListing> {
  const releaseId = await store.findRelease(signal);
  const assets = releaseId === null ? [] : await store.listAssets(releaseId, signal);
  // A manifest whose upload never finished was never published.
  const manifests = assets.flatMap(asset => {
    const id = asset.state === "uploaded" ? readManifestAsset(asset.name) : null;
    return id === null ? [] : [{ id, asset }];
  }).sort((left, right) => left.id < right.id ? 1 : left.id > right.id ? -1 : 0);
  return { releaseId, assets, manifests };
}
