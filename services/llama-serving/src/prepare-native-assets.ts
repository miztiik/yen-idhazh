/** Verify and stage validated native model files and llama.cpp archives. */
import { createHash } from "node:crypto";
import { constants, createReadStream, createWriteStream } from "node:fs";
import { chmod, cp, lstat, mkdir, mkdtemp, open, readdir, realpath, rename, rm } from "node:fs/promises";
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import {
  LlamaRuntimeReleaseSchema, ModelObservationSchema, type LlamaRuntimeRelease, type ModelObservation,
} from "@idhazh/common-contracts/schemas/llama-serving";
import type { ServingPreset, ServingSettings } from "./load-serving-settings";
import { modelAssetUrl, requireMatchingModelObservation } from "./resolve-model-observation";

type Integrity = { byte_count?: number | null | undefined; sha256: string | null };
type ModelFile = Integrity & { repo: string; revision: string; file: string; sha256: string };
type AssetSetup = { operation: string; signal: AbortSignal };
type ArchiveSetup = AssetSetup & { archive: string; pin: Integrity };
type RuntimeSetup = ArchiveSetup & { scratch: string };
type ObservedIntegrity = ({
  byte_count: number;
  max_bytes?: never;
} | {
  byte_count?: never;
  max_bytes: number;
}) & {
  content_id: ModelObservation["files"][number]["content_id"];
};
type Verification = { mismatch?: (detail: string) => Error; toolMs?: number; snapshot?: string };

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

async function verifyAsset(
  path: string, label: string, expected: Integrity | ObservedIntegrity, signal: AbortSignal, proof: Verification = {},
) {
  signal.throwIfAborted();
  const mismatch = proof.mismatch ?? ((detail: string) => new Error(`${label} ${detail}`));
  const before = await lstat(path);
  if (!before.isFile()) throw new Error(`${label} is not a regular file of its declared size`);
  if (expected.byte_count != null && before.size !== expected.byte_count) {
    throw mismatch("is not a regular file of its declared size");
  }
  if ("max_bytes" in expected && expected.max_bytes !== undefined && before.size > expected.max_bytes) {
    throw new Error(`${label} exceeds its configured byte bound`);
  }
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.dev !== before.dev || info.ino !== before.ino || info.size !== before.size) {
      throw new Error(`${label} changed while opening it`);
    }
    const identity = "content_id" in expected ? expected.content_id
      : expected.sha256 === null ? null : { kind: "sha256", digest: expected.sha256 };
    let digest: string;
    if (identity?.kind === "git-blob") {
      if (proof.toolMs === undefined) throw new Error("Git blob verification requires a tool deadline");
      // Regular-file stdin lets Git hash the blob without pathname filters or buffering a pipe.
      const nullDevice = process.platform === "win32" ? "NUL" : "/dev/null";
      const { code, output } = await runAssetTool([
        "git", `--git-dir=${nullDevice}`, "-c", "core.bigFileThreshold=1", "hash-object", "--no-filters", "--stdin",
      ], { operation: "bound Git blob verification", signal }, {
        stdin: handle.fd, stdoutBytes: 42, timeoutMs: proof.toolMs,
        env: { GIT_CONFIG_GLOBAL: nullDevice, GIT_CONFIG_NOSYSTEM: "1", GIT_DEFAULT_HASH: "sha1" },
      });
      if (code !== 0) throw new Error(`Could not verify the Git blob for ${label}`);
      digest = output.trim();
    } else {
      const hash = createHash("sha256");
      let size = 0;
      const take = (chunk: Buffer) => { size += chunk.length; hash.update(chunk); };
      const stream = handle.createReadStream({ autoClose: false, signal, end: info.size });
      if (proof.snapshot === undefined) {
        for await (const chunk of stream) take(chunk);
      } else {
        const measure = new Transform({ transform(chunk, _, done) { take(chunk); done(null, chunk); } });
        await pipeline(stream, measure, createWriteStream(proof.snapshot, { flags: "wx", mode: 0o600 }), { signal });
      }
      if (size !== info.size) throw mismatch("changed size during verification");
      digest = hash.digest("hex");
    }
    signal.throwIfAborted();
    const after = await lstat(path);
    if (!after.isFile() || after.dev !== info.dev || after.ino !== info.ino
      || after.size !== info.size || after.mtimeMs !== info.mtimeMs || after.ctimeMs !== info.ctimeMs) {
      throw mismatch("changed while verifying it");
    }
    if (identity !== null && digest !== identity.digest) {
      throw mismatch(`differs from its declared ${identity.kind === "git-blob" ? "Git blob ID" : "SHA-256"}`);
    }
    if (identity === null) console.warn(`::warning::${label}: upstream published no SHA-256; downloaded ${digest}`);
  } finally {
    await handle.close();
  }
}

type ToolOptions = { stdin?: number; stdoutBytes?: number; timeoutMs?: number; env?: Record<string, string>; cwd?: string };
async function runAssetTool(argv: [string, ...string[]], { operation, signal }: AssetSetup, options: ToolOptions = {}) {
  const command = Bun.which(argv[0]);
  if (command === null) throw new Error(`${argv[0]} is not installed for ${operation}`);
  const child = Bun.spawn([command, ...argv.slice(1)], {
    env: options.env ?? {}, stdin: options.stdin ?? "ignore", stderr: "ignore", signal,
    stdout: options.stdoutBytes === undefined ? "ignore" : "pipe",
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    ...(options.stdoutBytes === undefined ? {} : { maxBuffer: options.stdoutBytes }),
    ...(options.timeoutMs === undefined ? {} : { timeout: options.timeoutMs, killSignal: "SIGKILL" }),
  });
  const [code, output] = await Promise.all([child.exited, child.stdout === undefined ? "" : new Response(child.stdout).text()]);
  signal.throwIfAborted();
  return { code, output };
}

async function runAssetCommand(
  argv: [string, ...string[]], setup: AssetSetup, failure: string, options?: ToolOptions,
) {
  const { code } = await runAssetTool(argv, setup, options);
  if (code !== 0) throw new Error(failure);
}

async function stageAsset(target: string, obtain: (part: string) => Promise<void>, verify: (part: string) => Promise<void>) {
  const part = `${target}.part`;
  // Reserve the sibling ourselves; curl must never open a restored symlink.
  await (await open(part, "wx", 0o600)).close();
  try {
    await obtain(part);
    await verify(part);
    await rename(part, target);
  } finally {
    await rm(part, { force: true });
  }
}

function downloadAsset(url: string, target: string, label: string, expected: Integrity, setup: AssetSetup) {
  return stageAsset(target, part => runAssetCommand([
    "curl", "--disable", "--silent", "--fail", "--location", "--proto", "=https", "--proto-redir", "=https",
    "--connect-timeout", String(CONNECT_SECONDS), "--max-time", String(TRANSFER_SECONDS),
    "--retry", String(DOWNLOAD_RETRIES), "--speed-limit", String(MIN_BYTES_PER_SECOND),
    "--speed-time", String(CONNECT_SECONDS), "--output", part,
    ...(expected.byte_count == null ? [] : ["--max-filesize", String(expected.byte_count)]), "--", url,
  ], setup, `Could not download ${label}`), part => verifyAsset(part, label, expected, setup.signal));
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

const OBSERVED_SETUP = "Observed llama asset preparation";

function requireReleaseDigest(input: LlamaRuntimeRelease) {
  const release = LlamaRuntimeReleaseSchema.parse(input);
  if (release.sha256 === null) throw new Error("Selected llama.cpp release has no upstream SHA-256");
  return { ...release, sha256: release.sha256 };
}

export function buildObservedModelCacheKey(observation: ModelObservation, release: LlamaRuntimeRelease): string {
  const { files } = ModelObservationSchema.parse(observation);
  const { build, asset, sha256 } = requireReleaseDigest(release);
  const identity = [files.map(({ repo, file, byte_count, content_id }) =>
    [repo, file, byte_count, content_id.kind, content_id.digest]), [build, asset, sha256]];
  return `llama-observed-${createHash("sha256").update(JSON.stringify(identity)).digest("hex")}`;
}

class ModelSourceMoved extends Error {
  readonly code = "MODEL_SOURCE_MOVED";
  constructor(file: string, detail: string) { super(`MODEL_SOURCE_MOVED: ${file} ${detail}`); }
}

async function ensureAssetDirectory(root: string, segments: readonly string[], create: boolean) {
  let directory = root;
  for (const segment of segments) {
    directory = join(directory, segment);
    if (create) {
      try { await mkdir(directory, { mode: 0o700 }); }
      catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
      }
    }
    if (!(await lstat(directory)).isDirectory()) throw new Error("Native asset directory is not a regular directory");
  }
  return directory;
}

async function verifyOrDownload(
  path: string, url: URL, label: string, expected: ObservedIntegrity, settings: ServingSettings, signal: AbortSignal,
  downloadMissing: boolean, modelFile = false,
) {
  const controls = settings.assets;
  const proof: Verification = {
    toolMs: controls.tool_timeout_ms,
    ...(modelFile ? { mismatch: (detail: string) => new ModelSourceMoved(label, detail) } : {}),
  };
  const verify = (target: string) => verifyAsset(target, label, expected, signal, proof);
  signal.throwIfAborted();
  if (!downloadMissing || (await lstat(path, { throwIfNoEntry: false })) !== undefined) return verify(path);
  await stageAsset(path, async part => {
    const { code, output } = await runAssetTool([
      "curl", "--disable", "--silent", "--fail", "--location", "--proto", "=https", "--proto-redir", "=https",
      "--proxy", "", "--noproxy", "*", "--disallow-username-in-url", "--max-redirs", String(controls.download_max_redirects),
      "--header", "Accept-Encoding: identity",
      "--connect-timeout", String(controls.download_connect_seconds), "--max-time", String(controls.download_timeout_seconds),
      "--retry", String(controls.download_retries), "--retry-max-time", String(controls.download_timeout_seconds),
      "--speed-limit", String(controls.download_min_bytes_per_second), "--speed-time", String(controls.download_connect_seconds),
      "--max-filesize", String(expected.byte_count ?? expected.max_bytes), "--output", part, "--write-out", "%{http_code}",
      "--", url.href,
    ], { operation: OBSERVED_SETUP, signal }, { stdoutBytes: 3, timeoutMs: controls.download_timeout_seconds * 1_000 });
    // curl exit 63 is CURLE_FILESIZE_EXCEEDED, not a transient transfer failure.
    if (modelFile && (code === 63 || output === "404" || output === "410")) {
      throw new ModelSourceMoved(label, "no longer matches the observed source");
    }
    if (code !== 0 || output !== "200") throw new Error(`Could not download ${label}`);
  }, verify);
}

type ObservedAssetInput = {
  root: string;
  scratch: string;
  preset: ServingPreset;
  observation: ModelObservation;
  release: LlamaRuntimeRelease;
  settings: ServingSettings;
  signal: AbortSignal;
};

export async function prepareObservedModelAssets(input: ObservedAssetInput & {
  downloadMissing?: boolean;
}): Promise<{ weights: readonly string[]; archive: string }> {
  const { root, scratch, preset, settings, signal, downloadMissing = true } = input;
  signal.throwIfAborted();
  const observation = requireMatchingModelObservation(preset, input.observation);
  const release = requireReleaseDigest(input.release);
  const relativeScratch = relative(resolve(root), resolve(scratch));
  if (!relativeScratch || relativeScratch === ".." || relativeScratch.startsWith(`..${sep}`) || isAbsolute(relativeScratch)) {
    throw new Error("Native asset scratch must be inside the workspace");
  }
  const workspace = await realpath(root);
  const archiveDirectory = await ensureAssetDirectory(workspace, relativeScratch.split(sep), downloadMissing);
  const archive = join(archiveDirectory, release.asset);
  const archiveUrl = new URL(settings.assets.runtime_release_base_url);
  archiveUrl.pathname = `${archiveUrl.pathname.replace(/\/$/u, "")}/${release.build}/${release.asset}`;
  const weights: string[] = [];
  for (const [index, declared] of preset.files.entries()) {
    const parts = declared.file.split("/");
    const leaf = parts.pop()!;
    const directory = await ensureAssetDirectory(workspace, ["backend", "models", ...parts], downloadMissing);
    const path = join(directory, leaf);
    await verifyOrDownload(
      path, modelAssetUrl(declared, settings, true), declared.file, observation.files[index]!,
      settings, signal, downloadMissing, true,
    );
    weights.push(path);
  }
  await verifyOrDownload(archive, archiveUrl, ARCHIVE_LABEL, {
    content_id: { kind: "sha256", digest: release.sha256 }, max_bytes: settings.assets.archive_max_bytes,
  }, settings, signal, downloadMissing);
  return { weights, archive };
}

export function verifyObservedModelAssets(input: ObservedAssetInput) {
  return prepareObservedModelAssets({ ...input, downloadMissing: false });
}

type TarEntry = { name: string; kind: "-" | "d" | "l"; size: number; target?: string };
const TAR_PATH = /^[A-Za-z0-9][A-Za-z0-9._+-]*(?:\/[A-Za-z0-9][A-Za-z0-9._+-]*)*$/u;
const TAR_HEADER_BYTES = 512;
const TAR_NAME_BYTES = 100;
const TAR_MAGIC_OFFSET = 257;
const TAR_MAGIC = "ustar";
// GNU tar and bsdtar both escape non-printing names in these C-locale listings.
const GNU_ENTRY = /^([-dl])[rwx-]{9}\s+\d+\/\d+\s+(\d+)\s+\d{4}-\d\d-\d\d \d\d:\d\d (.+)$/u;
const BSD_ENTRY = /^([-dl])[rwx-]{9}\s+\d+\s+\d+\s+\d+\s+(\d+)\s+[A-Z][a-z]{2}\s+\d+\s+(?:\d\d:\d\d|\d{4}) (.+)$/u;

function safeTarPath(path: string) {
  return TAR_PATH.test(path) && path.split("/").every(part => !part.endsWith(".") && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(part));
}

function inspectTar(listing: string, limits: ServingSettings["assets"]): TarEntry {
  const refused = () => new Error("Selected runtime archive has unsafe or unsupported members");
  const entries = new Map<string, TarEntry>();
  if (!listing.endsWith("\n")) throw refused();
  const lines = listing.replace(/\r?\n$/u, "").split(/\r?\n/u);
  if (lines.length > limits.archive_max_members) throw refused();
  let bytes = 0;
  for (const line of lines) {
    const match = GNU_ENTRY.exec(line) ?? BSD_ENTRY.exec(line);
    const kind = match?.[1] as TarEntry["kind"] | undefined;
    const size = Number(match?.[2]);
    const members = match?.[3]?.split(" -> ");
    const [raw, link] = members ?? [];
    if (kind === undefined || !Number.isSafeInteger(size) || raw === undefined
      || members?.length !== (kind === "l" ? 2 : 1) || (kind === "d" && !line.startsWith("drwx"))) {
      throw refused();
    }
    if (kind === "d" && (raw === "./" || raw === ".")) continue;
    const clean = raw.replace(/^\.\//u, "");
    const name = kind === "d" ? clean.replace(/\/$/u, "") : clean;
    const target = link?.replace(/^\.\//u, "");
    if (!safeTarPath(name) || entries.has(name.toLowerCase()) || (target !== undefined && !safeTarPath(target))) throw refused();
    bytes += size;
    if (bytes > limits.archive_max_unpacked_bytes) throw refused();
    entries.set(name.toLowerCase(), { name, kind, size, ...(target === undefined ? {} : { target }) });
  }
  for (const entry of entries.values()) {
    let parent = posix.dirname(entry.name);
    while (parent !== ".") {
      const member = entries.get(parent.toLowerCase());
      if (member !== undefined && (member.name !== parent || member.kind !== "d")) throw refused();
      parent = posix.dirname(parent);
    }
    let linked = entry;
    const seen = new Set<string>();
    while (linked.target !== undefined) {
      if (seen.has(linked.name)) throw refused();
      seen.add(linked.name);
      const name = posix.join(posix.dirname(linked.name), linked.target);
      const member = entries.get(name.toLowerCase());
      if (member === undefined || member.name !== name || member.kind === "d") throw refused();
      linked = member;
    }
  }
  const binaries = [...entries.values()].filter(entry => entry.kind === "-" && posix.basename(entry.name) === SERVER);
  const [binary] = binaries;
  if (binaries.length !== 1 || binary === undefined || binary.size === 0) {
    throw new Error("Selected runtime must contain one non-empty regular llama-server");
  }
  return binary;
}

async function expandRuntimeArchive(snapshot: string, tar: string, maxBytes: number, signal: AbortSignal) {
  let bytes = 0;
  const bound = new Transform({
    transform(chunk, _, done) {
      bytes += chunk.length;
      if (bytes > maxBytes) done(new Error("Unpacked runtime archive exceeds its configured byte bound"));
      else done(null, chunk);
    },
  });
  await pipeline(createReadStream(snapshot), createGunzip(), bound, createWriteStream(tar, { flags: "wx", mode: 0o600 }), { signal });
  // The tool must read the already bounded tar, not auto-decompress a nested format.
  const file = await open(tar, "r");
  try {
    const header = Buffer.alloc(TAR_HEADER_BYTES);
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    const firstName = header.toString("latin1", 0, TAR_NAME_BYTES).split("\0", 1)[0]!;
    if (bytesRead !== header.length
      || header.toString("latin1", TAR_MAGIC_OFFSET, TAR_MAGIC_OFFSET + TAR_MAGIC.length) !== TAR_MAGIC
      || !/^[A-Za-z0-9._+/@-]+$/u.test(firstName)) {
      throw new Error("Unpacked runtime archive must be a plain tar");
    }
  } finally { await file.close(); }
}

export async function withVerifiedObservedNativeRuntime<Result>(input: {
  archive: string;
  release: LlamaRuntimeRelease;
  scratch: string;
  settings: ServingSettings;
  signal: AbortSignal;
  use: (binary: string) => Promise<Result>;
}): Promise<Result> {
  const { archive, scratch, settings: { assets: limits }, signal, use } = input;
  signal.throwIfAborted();
  const release = requireReleaseDigest(input.release);
  if (!(await lstat(scratch)).isDirectory() || resolve(archive) !== join(await realpath(scratch), release.asset)) {
    throw new Error("Selected runtime archive must be the named archive in serving scratch");
  }
  const work = await mkdtemp(join(scratch, "runtime-"));
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(limits.tool_timeout_ms)]);
  const setup = { operation: OBSERVED_SETUP, signal: deadline };
  const tool = { cwd: work, env: { LC_ALL: "C", TZ: "UTC" }, timeoutMs: limits.tool_timeout_ms };
  try {
    const snapshot = join(work, "archive.tar.gz");
    const tarName = "archive.tar";
    const tar = join(work, tarName);
    await verifyAsset(archive, ARCHIVE_LABEL, {
      content_id: { kind: "sha256", digest: release.sha256 }, max_bytes: limits.archive_max_bytes,
    }, deadline, { snapshot });
    await expandRuntimeArchive(snapshot, tar, limits.archive_max_unpacked_bytes, deadline);
    await rm(snapshot);
    const listing = await runAssetTool(["tar", "--numeric-owner", "-tvf", tarName], setup, {
      ...tool, stdoutBytes: limits.archive_max_listing_bytes,
    });
    if (listing.code !== 0) throw new Error("Could not inspect the selected llama.cpp runtime");
    const server = inspectTar(listing.output, limits);
    const unpackedName = "unpacked";
    const unpacked = join(work, unpackedName);
    await mkdir(unpacked, { mode: 0o700 });
    await runAssetCommand([
      "tar", "--no-same-owner", "--no-same-permissions", "--no-acls", "--no-xattrs", "-xf", tarName, "-C", unpackedName,
    ], setup, "Could not unpack the selected llama.cpp runtime", tool);
    const source = join(unpacked, ...server.name.split("/"));
    const stat = await lstat(source);
    if (!stat.isFile() || stat.size !== server.size) throw new Error("Extracted llama-server differs from the verified archive");
    const verified = join(work, "verified");
    await rename(dirname(source), verified);
    const binary = join(verified, SERVER);
    await chmod(binary, 0o755);
    deadline.throwIfAborted();
    return await use(binary);
  } finally {
    try { await rm(work, { recursive: true, force: true }); }
    catch { console.error("::warning::Could not remove the private runtime extraction"); }
  }
}
