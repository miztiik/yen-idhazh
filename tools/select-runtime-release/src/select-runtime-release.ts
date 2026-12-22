/** Which published release carries the Ubuntu x64 CPU archive a run installs? */

export interface RuntimeRelease {
  readonly build: string;
  readonly asset: string;
  readonly sha256: string | null;
}

interface CpuArchive {
  readonly name: string;
  readonly build: string;
  readonly digest: unknown;
}

type Row = Record<string, unknown>;

// The upstream archive spelling, not a release policy.
const CPU_ARCHIVE = /^llama-(b\d+)-bin-ubuntu-x64\.tar\.gz$/;
const DIGEST_PREFIX = "sha256:";
const SHA256 = /^[0-9a-f]{64}$/;

function isRow(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireRow(value: unknown): Row {
  if (!isRow(value)) throw new Error("release metadata entries must be objects");
  return value;
}

function findCpuArchives(assets: readonly unknown[]): CpuArchive[] {
  const found: CpuArchive[] = [];
  for (const asset of assets) {
    if (!isRow(asset) || typeof asset.name !== "string") continue;
    const build = CPU_ARCHIVE.exec(asset.name)?.[1];
    if (build !== undefined) found.push({ name: asset.name, build, digest: asset.digest });
  }
  return found;
}

function readDigest(digest: unknown): string | null {
  if (digest === undefined || digest === null) return null;
  if (typeof digest !== "string" || !digest.startsWith(DIGEST_PREFIX)) {
    throw new Error("release metadata contains an unsupported archive digest");
  }
  const sha256 = digest.slice(DIGEST_PREFIX.length);
  if (!SHA256.test(sha256)) throw new Error("runtime release sha256 must be a lowercase SHA-256 digest");
  return sha256;
}

function compareNewestFirst(left: Row, right: Row): number {
  const a = String(left.published_at ?? "");
  const b = String(right.published_at ?? "");
  return a < b ? 1 : a > b ? -1 : 0;
}

/** Choose the newest published release that carries exactly one CPU archive. */
export function selectRuntimeRelease(listing: readonly unknown[]): RuntimeRelease {
  for (const release of listing.map(requireRow).sort(compareNewestFirst)) {
    if (release.draft || !release.published_at) continue;
    if (!Array.isArray(release.assets)) throw new Error("release metadata has no asset list");
    const archives = findCpuArchives(release.assets);
    const [archive] = archives;
    if (archive === undefined) continue;
    if (archives.length !== 1) throw new Error("release metadata has multiple Ubuntu x64 CPU archives");
    if (release.tag_name !== archive.build) throw new Error("release tag and CPU archive build disagree");
    return { build: archive.build, asset: archive.name, sha256: readDigest(archive.digest) };
  }
  throw new Error("published release metadata contains no Ubuntu x64 CPU archive");
}
