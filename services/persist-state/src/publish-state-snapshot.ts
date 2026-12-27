/** How does a loaded directory become the next published snapshot? */
import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { ReleaseStore } from "./call-release-assets";
import {
  MAX_ASSET_BYTES, SnapshotManifestSchema, STATE_CONTRACT_VERSION,
  type PublishStateSnapshotRequest, type SnapshotAsset, type SnapshotDraft, type SnapshotManifest,
} from "./declare-state-contracts";
import { openSnapshotDirectory, readSnapshotDraft, type SnapshotDirectory } from "./keep-snapshot-directory";
import { listSnapshotManifests, type ReleaseListing } from "./list-snapshot-manifests";
import type { StateConfig } from "./load-state-config";
import { createSnapshotId, nameManifestAsset, nameReleaseAsset, readReleaseAsset, readSnapshotFile } from "./name-state-assets";
import { StateRefusal } from "./refuse-state-request";
import { removeUnkeptAssets } from "./remove-unkept-assets";
import { listsBytes, readSnapshotManifest } from "./verify-snapshot-manifest";

export type PublishContext = Readonly<{
  store: ReleaseStore;
  config: StateConfig;
  root: string;
  workDirectory: string;
  signal: AbortSignal;
  now: () => Date;
  cleanupIncomplete: (failed: number) => void;
}>;

export type PublishOutcome = Readonly<{
  manifest: SnapshotManifest;
  uploaded: number;
  uploaded_bytes: number;
  deleted: number;
}>;

type LocalAsset = Readonly<{ path: string; asset: SnapshotAsset }>;

const invalid = (detail: string) => new StateRefusal("STATE_SNAPSHOT_INVALID", detail);

async function measureFile(directory: SnapshotDirectory, file: string): Promise<LocalAsset> {
  const path = join(directory.path, file);
  const info = await stat(path).catch(() => null);
  if (info === null || !info.isFile()) throw invalid(`${file} is not in the directory`);
  if (info.size === 0 || info.size > MAX_ASSET_BYTES) throw invalid(`${file} is empty or too large for a release asset`);
  const hasher = new Bun.CryptoHasher("sha256");
  let bytes = 0;
  for await (const chunk of Bun.file(path).stream()) {
    hasher.update(chunk);
    bytes += chunk.byteLength;
  }
  const sha256 = hasher.digest("hex");
  const { kind } = readSnapshotFile(file)!;
  return { path, asset: { name: nameReleaseAsset(file, sha256), kind, sha256, bytes } };
}

function requireHead(release: ReleaseListing, head: string | null, draft: SnapshotDraft): void {
  const current = release.manifests[0]?.id ?? null;
  if (current !== head || current !== draft.head_snapshot_id) {
    throw new StateRefusal("STATE_HEAD_MOVED", "another snapshot was published since this one was loaded");
  }
}

async function readBase(
  context: PublishContext, release: ReleaseListing, baseId: string | null,
): Promise<SnapshotManifest | null> {
  if (baseId === null) return null;
  const listed = release.manifests.find(manifest => manifest.id === baseId);
  if (listed === undefined) throw new StateRefusal("STATE_UNUSABLE", "the base snapshot is no longer kept");
  return readSnapshotManifest(context.store, listed.asset, listed.id, context.signal);
}

function carryAssets(base: SnapshotManifest | null, release: ReleaseListing, files: readonly string[]): SnapshotAsset[] {
  const held = new Map((base?.assets ?? []).map(asset => [readReleaseAsset(asset.name)!.name, asset]));
  const listed = new Map(release.assets.map(asset => [asset.name, asset]));
  return files.map(file => {
    const asset = held.get(file);
    if (asset === undefined) throw invalid(`${file} is not in the base snapshot, so it cannot be carried`);
    const found = listed.get(asset.name);
    if (found === undefined || !listsBytes(found, asset.sha256, asset.bytes)) {
      throw new StateRefusal("STATE_UNUSABLE", `${file} of the base snapshot is gone or differs`);
    }
    return asset;
  });
}

export async function publishStateSnapshot(
  context: PublishContext, request: PublishStateSnapshotRequest,
): Promise<PublishOutcome> {
  const { store, signal } = context;
  const directory = openSnapshotDirectory(context.root, context.workDirectory, request.directory);
  const draft = await readSnapshotDraft(directory);
  if (draft.integrity !== "valid") throw invalid("only a snapshot marked valid is published");
  if (draft.encoder === null) throw invalid("name the encoder recipe before publishing");

  let release = await listSnapshotManifests(store, signal);
  requireHead(release, request.head, draft);
  const base = await readBase(context, release, draft.base_snapshot_id);
  const carried = carryAssets(base, release, draft.carried_files);
  for (const file of draft.carried_files) {
    // A carried file is republished as it was, so a local copy of it would be silently ignored.
    if (await Bun.file(join(directory.path, file)).exists()) throw invalid(`${file} is both carried and in the directory`);
  }
  const local: LocalAsset[] = [];
  for (const file of draft.files) local.push(await measureFile(directory, file));

  const releaseId = release.releaseId ?? await store.createRelease(signal);
  const fellBack = draft.base_snapshot_id !== request.head;
  const listed = new Map(release.assets.map(asset => [asset.name, asset]));
  const inBase = new Set(base?.assets.map(asset => asset.name));
  let uploaded = 0;
  let uploadedBytes = 0;
  const upload = async (asset: Pick<SnapshotAsset, "name" | "sha256" | "bytes">, body: Blob) => {
    const reply = await store.uploadAsset(releaseId, asset.name, body, signal);
    if (!listsBytes(reply, asset.sha256, asset.bytes)) {
      await store.deleteAsset(reply.id, signal);
      throw new StateRefusal("STATE_PUBLISH_FAILED", "an uploaded asset differs from its file");
    }
  };
  for (const { path, asset } of local) {
    const existing = listed.get(asset.name);
    // After a fallback, only the base's own assets were checked, so anything else is uploaded again.
    if (existing !== undefined && listsBytes(existing, asset.sha256, asset.bytes) && (!fellBack || inBase.has(asset.name))) {
      continue;
    }
    // A broken or unfinished upload keeps its name, and GitHub refuses a second asset with it.
    if (existing !== undefined) await store.deleteAsset(existing.id, signal);
    await upload(asset, Bun.file(path));
    uploaded += 1;
    uploadedBytes += asset.bytes;
  }

  // Uploads take minutes, so the head is read again just before the commit.
  release = await listSnapshotManifests(store, signal);
  requireHead(release, request.head, draft);
  const now = context.now();
  const manifest = SnapshotManifestSchema.parse({
    schema_version: STATE_CONTRACT_VERSION,
    snapshot_id: createSnapshotId(now, request.head),
    base_snapshot_id: draft.base_snapshot_id,
    created_at: now.toISOString(),
    encoder: draft.encoder,
    lifecycle_settings: draft.lifecycle_settings,
    story_days: draft.story_days,
    consumed_facts: draft.consumed_facts,
    integrity: draft.integrity,
    // A run that fell back from a broken head says so, whatever the draft claims.
    input_coverage: fellBack ? "partial" : draft.input_coverage,
    unresolved_count: draft.unresolved_count,
    assets: [...local.map(item => item.asset), ...carried].sort((left, right) => left.name < right.name ? -1 : 1),
  });
  const body = new TextEncoder().encode(`${JSON.stringify(manifest)}\n`);
  // The manifest upload is the commit point; nothing before it changes what a load sees.
  await upload({
    name: nameManifestAsset(manifest.snapshot_id), bytes: body.byteLength,
    sha256: new Bun.CryptoHasher("sha256").update(body).digest("hex"),
  }, new Blob([body]));

  let removal = { deleted: 0, failed: 1 };
  try {
    removal = await removeUnkeptAssets({ store, signal, keep: context.config.snapshots_kept, published: manifest, base });
  } catch {
    // The snapshot is published; the next publish removes what this one could not.
  }
  if (removal.failed > 0) context.cleanupIncomplete(removal.failed);
  return { manifest, uploaded, uploaded_bytes: uploadedBytes, deleted: removal.deleted };
}
