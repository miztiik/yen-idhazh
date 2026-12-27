/** Which snapshot does a run start from, and where are its files? */
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { ReleaseStore } from "./call-release-assets";
import {
  STATE_CONTRACT_VERSION,
  type LoadStateSnapshotRequest, type LoadStateSnapshotResult, type SnapshotAsset, type SnapshotDraft,
  type SnapshotManifest,
} from "./declare-state-contracts";
import {
  createSnapshotDirectory, openSnapshotDirectory, readSnapshotDraft, writeSnapshotDraft, type SnapshotDirectory,
} from "./keep-snapshot-directory";
import { listSnapshotManifests } from "./list-snapshot-manifests";
import type { StateConfig } from "./load-state-config";
import { readReleaseAsset } from "./name-state-assets";
import { StateRefusal } from "./refuse-state-request";
import {
  BrokenSnapshotError, downloadSnapshotAsset, findManifestAssets, readSnapshotManifest, type BrokenReason,
} from "./verify-snapshot-manifest";

export type LoadContext = Readonly<{
  store: ReleaseStore;
  config: StateConfig;
  root: string;
  workDirectory: string;
  signal: AbortSignal;
  passedOver: (snapshotId: string, reason: BrokenReason) => void;
}>;

// The manifest contract already proved that every asset name parses.
const fileOf = (asset: SnapshotAsset) => readReleaseAsset(asset.name)!.name;

function wanted(asset: SnapshotAsset, coldMonths: readonly string[]): boolean {
  return asset.kind !== "cold" || coldMonths.includes(readReleaseAsset(asset.name)!.period!);
}

async function loadSnapshot(context: LoadContext, request: LoadStateSnapshotRequest): Promise<LoadStateSnapshotResult> {
  const { store, config, signal } = context;
  const release = await listSnapshotManifests(store, signal);
  const head = release.manifests[0]?.id ?? null;
  const directory = await createSnapshotDirectory(context.root, context.workDirectory);
  let base: SnapshotManifest | null = null;
  let downloaded = 0;
  for (const candidate of release.manifests.slice(0, config.snapshots_kept)) {
    const written: string[] = [];
    try {
      const manifest = await readSnapshotManifest(store, candidate.asset, candidate.id, signal);
      const listed = findManifestAssets(manifest, release.assets);
      for (const asset of manifest.assets.filter(asset => wanted(asset, request.cold_months))) {
        const path = join(directory.path, fileOf(asset));
        await downloadSnapshotAsset(store, listed.get(asset.name)!, asset, path, signal);
        written.push(path);
        downloaded += asset.bytes;
      }
      base = manifest;
      break;
    } catch (error) {
      if (!(error instanceof BrokenSnapshotError)) throw error;
      context.passedOver(candidate.id, error.reason);
      for (const path of written) await rm(path, { force: true });
    }
  }
  if (base === null && !request.allow_empty_start) {
    throw head === null
      ? new StateRefusal("STATE_MISSING", "the release holds no snapshot, and an empty start was not asked for")
      : new StateRefusal("STATE_UNUSABLE", "no kept snapshot can be used");
  }
  const assets = base?.assets ?? [];
  const fellBack = (base?.snapshot_id ?? null) !== head;
  const draft: SnapshotDraft = {
    version: STATE_CONTRACT_VERSION,
    head_snapshot_id: head,
    base_snapshot_id: base?.snapshot_id ?? null,
    encoder: base?.encoder ?? null,
    lifecycle_settings: base?.lifecycle_settings ?? {},
    story_days: base?.story_days ?? { covered: [], missing: [] },
    consumed_facts: base?.consumed_facts ?? [],
    // The caller marks it valid once its own checks on the changed stores pass.
    integrity: "invalid",
    input_coverage: fellBack ? "partial" : base?.input_coverage ?? "complete",
    unresolved_count: base?.unresolved_count ?? 0,
    files: assets.filter(asset => wanted(asset, request.cold_months)).map(fileOf),
    carried_files: assets.filter(asset => !wanted(asset, request.cold_months)).map(fileOf),
  };
  await writeSnapshotDraft(directory, draft);
  return {
    version: STATE_CONTRACT_VERSION, directory: directory.relative, manifest: base, head,
    used_previous: base !== null && fellBack, downloaded_bytes: downloaded,
  };
}

/** Downloads more cold months from the directory's own base into it. */
async function addColdMonths(
  context: LoadContext, request: LoadStateSnapshotRequest, directory: SnapshotDirectory,
): Promise<LoadStateSnapshotResult> {
  const { store, signal } = context;
  const draft = await readSnapshotDraft(directory);
  const answer = (manifest: SnapshotManifest | null, downloaded: number): LoadStateSnapshotResult => ({
    version: STATE_CONTRACT_VERSION, directory: directory.relative, manifest, head: draft.head_snapshot_id,
    used_previous: manifest !== null && manifest.snapshot_id !== draft.head_snapshot_id, downloaded_bytes: downloaded,
  });
  if (draft.base_snapshot_id === null) return answer(null, 0);
  const release = await listSnapshotManifests(store, signal);
  const base = release.manifests.find(manifest => manifest.id === draft.base_snapshot_id);
  // The base's manifest goes only once newer snapshots replace it.
  if (base === undefined) throw new StateRefusal("STATE_HEAD_MOVED", "the base snapshot is no longer kept");
  const manifest = await readSnapshotManifest(store, base.asset, base.id, signal);
  const listed = findManifestAssets(manifest, release.assets);
  const missing = manifest.assets.filter(asset =>
    asset.kind === "cold" && wanted(asset, request.cold_months) && draft.carried_files.includes(fileOf(asset)));
  let downloaded = 0;
  for (const asset of missing) {
    await downloadSnapshotAsset(store, listed.get(asset.name)!, asset, join(directory.path, fileOf(asset)), signal);
    downloaded += asset.bytes;
  }
  const fetched = new Set(missing.map(fileOf));
  await writeSnapshotDraft(directory, {
    ...draft, files: [...draft.files, ...fetched], carried_files: draft.carried_files.filter(file => !fetched.has(file)),
  });
  return answer(manifest, downloaded);
}

export async function loadStateSnapshot(
  context: LoadContext, request: LoadStateSnapshotRequest,
): Promise<LoadStateSnapshotResult> {
  if (request.directory === null) return loadSnapshot(context, request);
  return addColdMonths(context, request, openSnapshotDirectory(context.root, context.workDirectory, request.directory));
}
