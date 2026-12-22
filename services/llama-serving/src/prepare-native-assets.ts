/** Verify and stage validated native model files and llama.cpp archives. */
import { createHash } from "node:crypto";
import { chmod, cp, lstat, mkdir, mkdtemp, open, readdir, realpath, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";

type Integrity = { byte_count?: number | null | undefined; sha256: string | null };
type ModelFile = Integrity & { repo: string; revision: string; file: string; sha256: string };
type AssetSetup = { operation: string; signal: AbortSignal };
type ArchiveSetup = AssetSetup & { archive: string; pin: Integrity };
type RuntimeSetup = ArchiveSetup & { scratch: string };

const ARCHIVE_LABEL = "Selected llama.cpp archive";
const SERVER = "llama-server";

// Keep the established model download deadline, retry count and slow-transfer floor.
const CONNECT_SECONDS = 60;
const TRANSFER_SECONDS = 1_800;
const DOWNLOAD_RETRIES = 2;
const MIN_BYTES_PER_SECOND = 1_000_000;

export function buildNativeModelCacheKey(files: readonly ModelFile[], build: string): string {
  const digest = createHash("sha256").update(files.map(
    ({ repo, revision, file, sha256 }) => [repo, revision, file, sha256].join("\t"),
  ).join("\n")).digest("hex");
  // This is the shared model-server action's cache format, not a trust claim about its contents.
  return `llm-${digest}-${build}-v5`;
}

async function verifyAsset(path: string, label: string, expected: Integrity, signal: AbortSignal) {
  const before = await lstat(path);
  if (!before.isFile() || (expected.byte_count != null && before.size !== expected.byte_count)) {
    throw new Error(`${label} is not a regular file of its declared size`);
  }
  const handle = await open(path, "r");
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.dev !== before.dev || info.ino !== before.ino || info.size !== before.size) {
      throw new Error(`${label} changed while opening it`);
    }
    const hash = createHash("sha256");
    for await (const chunk of handle.createReadStream({ autoClose: false, signal })) hash.update(chunk);
    signal.throwIfAborted();
    const digest = hash.digest("hex");
    if (expected.sha256 !== null && digest !== expected.sha256) throw new Error(`${label} differs from its declared SHA-256`);
    if (expected.sha256 === null) console.warn(`::warning::${label}: upstream published no SHA-256; downloaded ${digest}`);
  } finally {
    await handle.close();
  }
}

async function runAssetCommand(argv: [string, ...string[]], { operation, signal }: AssetSetup, failure: string) {
  const command = Bun.which(argv[0]);
  if (command === null) throw new Error(`${argv[0]} is not installed for ${operation}`);
  const child = Bun.spawn([command, ...argv.slice(1)], {
    env: {}, stdin: "ignore", stdout: "ignore", stderr: "ignore", signal,
  });
  const code = await child.exited;
  signal.throwIfAborted();
  if (code !== 0) throw new Error(failure);
}

async function downloadAsset(url: string, target: string, label: string, expected: Integrity, setup: AssetSetup) {
  const part = `${target}.part`;
  // Reserve the sibling ourselves; curl must never open a restored symlink.
  await (await open(part, "wx", 0o600)).close();
  try {
    await runAssetCommand([
      "curl", "--disable", "--silent", "--fail", "--location", "--proto", "=https", "--proto-redir", "=https",
      "--connect-timeout", String(CONNECT_SECONDS), "--max-time", String(TRANSFER_SECONDS),
      "--retry", String(DOWNLOAD_RETRIES), "--speed-limit", String(MIN_BYTES_PER_SECOND),
      "--speed-time", String(CONNECT_SECONDS), "--output", part,
      ...(expected.byte_count == null ? [] : ["--max-filesize", String(expected.byte_count)]), "--", url,
    ], setup, `Could not download ${label}`);
    await verifyAsset(part, label, expected, setup.signal);
    await rename(part, target);
  } finally {
    await rm(part, { force: true });
  }
}

export function downloadNativeRuntimeArchive(url: string, setup: ArchiveSetup) {
  return downloadAsset(url, setup.archive, ARCHIVE_LABEL, setup.pin, setup);
}

export async function verifyNativeWeights(files: readonly ModelFile[], setup: AssetSetup & {
  // The caller secures its cache directory; an empty path means its model directory.
  ensureDirectory: (relative: string) => Promise<string>;
  downloadUrl?: (asset: ModelFile) => string;
}) {
  const { ensureDirectory, downloadUrl, signal } = setup;
  const paths: string[] = [];
  for (const asset of files) {
    signal.throwIfAborted();
    const parts = asset.file.split("/");
    const name = parts.pop()!;
    const directory = await ensureDirectory(parts.join("/"));
    const path = join(directory, name);
    if (downloadUrl !== undefined && (await lstat(path, { throwIfNoEntry: false })) === undefined) {
      await downloadAsset(downloadUrl(asset), path, asset.file, asset, setup);
    } else {
      await verifyAsset(path, asset.file, asset, signal);
    }
    paths.push(await realpath(path));
  }
  return paths;
}

async function archiveServer(directory: string): Promise<string> {
  // This walks only the verified archive unpacked for this use, not a growing tree in the checkout.
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  const binaries = entries.filter(entry => entry.name === SERVER && entry.isFile());
  const [binary] = binaries;
  if (binaries.length !== 1 || binary === undefined) throw new Error("Selected runtime must contain one regular llama-server");
  return join(binary.parentPath, binary.name);
}

export async function withVerifiedNativeRuntime<Result>(input: RuntimeSetup & {
  use: (binary: string) => Promise<Result>;
}) {
  const { archive, pin, scratch, signal, operation, use } = input;
  await verifyAsset(archive, ARCHIVE_LABEL, pin, signal);
  const work = await mkdtemp(join(scratch, "runtime-"));
  try {
    const unpacked = join(work, "unpacked");
    const verified = join(work, "verified");
    await mkdir(unpacked);
    await runAssetCommand(["tar", "-xzf", archive, "-C", unpacked], input, "Could not unpack the selected llama.cpp runtime");
    await rename(dirname(await archiveServer(unpacked)), verified);
    const binary = join(verified, SERVER);
    await chmod(binary, 0o755);
    return await use(binary);
  } finally {
    try { await rm(work, { recursive: true, force: true }); }
    catch { console.error(`::warning title=${operation}::Could not remove the private runtime extraction`); }
  }
}

export function installNativeRuntimeCache(input: RuntimeSetup & { prepareDestination: () => Promise<string> }) {
  return withVerifiedNativeRuntime({
    ...input, use: async binary => {
      const destination = await input.prepareDestination();
      await rm(destination, { recursive: true, force: true });
      await cp(dirname(binary), destination, { recursive: true, verbatimSymlinks: true });
    },
  });
}
