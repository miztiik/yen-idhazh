/** Which file names does a snapshot use, in its job directory and as release assets? */
import { randomBytes } from "node:crypto";

export const SNAPSHOT_ASSET_KINDS = [
  "graph", "changes", "stories", "events", "clusters", "signatures", "cold", "replay",
] as const;
export type SnapshotAssetKind = (typeof SNAPSHOT_ASSET_KINDS)[number];

const MONTH = "\\d{4}-(?:0[1-9]|1[0-2])";
const ISO_WEEK = "\\d{4}-W(?:0[1-9]|[1-4]\\d|5[0-3])";

// A local file is <kind>[-<period>].<extension>; its release asset puts the content hash before the extension.
const SHAPES: Readonly<Record<SnapshotAssetKind, { period: string | null; extension: string }>> = {
  graph: { period: null, extension: "sqlite" },
  changes: { period: MONTH, extension: "jsonl\\.gz" },
  stories: { period: ISO_WEEK, extension: "tar" },
  events: { period: null, extension: "tar" },
  clusters: { period: null, extension: "tar" },
  signatures: { period: null, extension: "tar" },
  cold: { period: MONTH, extension: "tar" },
  replay: { period: null, extension: "tar" },
};

export type SnapshotFile = Readonly<{ name: string; kind: SnapshotAssetKind; period: string | null }>;

const PATTERNS = SNAPSHOT_ASSET_KINDS.map(kind => {
  const { period, extension } = SHAPES[kind];
  const stem = period === null ? `(${kind})()` : `(${kind})-(${period})`;
  return {
    kind,
    local: new RegExp(`^${stem}\\.(${extension})$`),
    release: new RegExp(`^${stem}-([0-9a-f]{64})\\.(${extension})$`),
  };
});

export function readSnapshotFile(name: string): SnapshotFile | null {
  for (const { kind, local } of PATTERNS) {
    const match = local.exec(name);
    if (match !== null) return { name, kind, period: match[2] || null };
  }
  return null;
}

export function readReleaseAsset(name: string): (SnapshotFile & { sha256: string }) | null {
  for (const { kind, release } of PATTERNS) {
    const match = release.exec(name);
    if (match !== null) {
      const [, , period, sha256, extension] = match;
      const file = `${period ? `${kind}-${period}` : kind}.${extension}`;
      return { name: file, kind, period: period || null, sha256: sha256! };
    }
  }
  return null;
}

export function nameReleaseAsset(file: string, sha256: string): string {
  const parsed = readSnapshotFile(file);
  if (parsed === null) throw new Error("Not a snapshot file name");
  const stem = parsed.period === null ? parsed.kind : `${parsed.kind}-${parsed.period}`;
  return `${stem}-${sha256}${file.slice(stem.length)}`;
}

// The id starts with its UTC publish instant, so ids sort in publish order.
export const SNAPSHOT_ID_PATTERN = /^\d{8}T\d{9}Z-[0-9a-f]{12}$/;
const MANIFEST_ASSET = /^manifest-(\d{8}T\d{9}Z-[0-9a-f]{12})\.json$/;

export function nameManifestAsset(snapshotId: string): string {
  return `manifest-${snapshotId}.json`;
}

export function readManifestAsset(name: string): string | null {
  return MANIFEST_ASSET.exec(name)?.[1] ?? null;
}

function compactInstant(instant: number): string {
  return new Date(instant).toISOString().replace(/[-:.]/g, "");
}

function readInstant(snapshotId: string): number {
  const [, year, month, day, hour, minute, second, milli] =
    /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z/.exec(snapshotId)!;
  return Date.UTC(+year!, +month! - 1, +day!, +hour!, +minute!, +second!, +milli!);
}

/** A new id that sorts after `head`, even when this runner's clock is behind the one that wrote it. */
export function createSnapshotId(now: Date, head: string | null): string {
  const instant = head === null ? now.getTime() : Math.max(now.getTime(), readInstant(head) + 1);
  return `${compactInstant(instant)}-${randomBytes(6).toString("hex")}`;
}
