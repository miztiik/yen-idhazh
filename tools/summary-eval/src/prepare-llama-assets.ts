/** How does preparation acquire and verify the pinned llama.cpp runtime archive and declared GGUF weights? */
import { createHash } from "node:crypto";
import { chmod, cp, lstat, mkdir, mkdtemp, open, readdir, rename, rm } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { describeRuntimeRelease } from "../../select-runtime-release/src/describe-runtime-release";
import { z } from "zod";
import type { DeclaredModelAsset, SelectedEvaluationModel } from "./select-evaluation-model";

const CONNECT_SECONDS = 60;
const TRANSFER_SECONDS = 1_800;
const DOWNLOAD_RETRIES = 2;
const MIN_BYTES_PER_SECOND = 1_000_000;
const RELEASE_DOWNLOAD = "https://github.com/ggml-org/llama.cpp/releases/download";
const HUB_ORIGIN = "https://huggingface.co";
const SERVER_BINARY_NAME = "llama-server";

export const RuntimeReleasePinSchema = z.strictObject({
  build: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
  asset: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\.tar\.gz$/),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type RuntimeReleasePin = z.infer<typeof RuntimeReleasePinSchema>;

function ensureInsideRoot(root: string, target: string): void {
  const rel = relative(root, target);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error("Asset destination escaped the repository root");
  }
}

export async function readSelectedRuntimeRelease(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<RuntimeReleasePin> {
  if (env.LLAMA_CPP_RELEASE !== undefined) {
    return RuntimeReleasePinSchema.parse(JSON.parse(env.LLAMA_CPP_RELEASE));
  }
  const output = await describeRuntimeRelease(env);
  const lines = new Map<string, string>();
  for (const line of output.split(/\r?\n/)) {
    const idx = line.indexOf("=");
    if (idx > 0) lines.set(line.slice(0, idx), line.slice(idx + 1));
  }
  const raw = lines.get("llama_cpp_release");
  if (!raw) throw new Error("Runtime selection did not produce llama_cpp_release");
  return RuntimeReleasePinSchema.parse(JSON.parse(raw));
}

async function verifyLocalFileDigest(
  filePath: string,
  expectedSha256: string,
  expectedBytes: number | null,
  signal: AbortSignal,
): Promise<void> {
  const before = await lstat(filePath);
  if (!before.isFile() || (expectedBytes !== null && before.size !== expectedBytes)) {
    throw new Error("Local asset is not a regular file of its declared byte size");
  }
  const handle = await open(filePath, "r");
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.dev !== before.dev || info.ino !== before.ino || info.size !== before.size) {
      throw new Error("Local asset changed during verification");
    }
    const hash = createHash("sha256");
    for await (const chunk of handle.createReadStream({ autoClose: false, signal })) {
      hash.update(chunk);
    }
    signal.throwIfAborted();
    if (hash.digest("hex") !== expectedSha256) {
      throw new Error("Local asset SHA-256 did not match its declared digest");
    }
  } finally {
    await handle.close();
  }
}

async function runExternalTool(
  argv: [string, ...string[]],
  signal: AbortSignal,
  failureMessage: string,
): Promise<void> {
  const executable = Bun.which(argv[0]);
  if (executable === null) {
    throw new Error(`Required tool ${argv[0]} is not installed`);
  }
  const child = Bun.spawn([executable, ...argv.slice(1)], {
    env: {},
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
    signal,
  });
  const exitCode = await child.exited;
  signal.throwIfAborted();
  if (exitCode !== 0) {
    throw new Error(failureMessage);
  }
}

async function downloadVerifiedFile(
  url: string,
  destination: string,
  expectedSha256: string,
  expectedBytes: number | null,
  signal: AbortSignal,
): Promise<void> {
  await mkdir(dirname(destination), { recursive: true });
  const partPath = `${destination}.part`;
  await rm(partPath, { force: true });
  await (await open(partPath, "wx", 0o600)).close();
  try {
    await runExternalTool(
      [
        "curl", "--disable", "--silent", "--fail", "--location",
        "--proto", "=https", "--proto-redir", "=https",
        "--connect-timeout", String(CONNECT_SECONDS),
        "--max-time", String(TRANSFER_SECONDS),
        "--retry", String(DOWNLOAD_RETRIES),
        "--speed-limit", String(MIN_BYTES_PER_SECOND),
        "--speed-time", String(CONNECT_SECONDS),
        "--output", partPath,
        ...(expectedBytes === null ? [] : ["--max-filesize", String(expectedBytes)]),
        "--", url,
      ],
      signal,
      `Failed to download ${url}`,
    );
    await verifyLocalFileDigest(partPath, expectedSha256, expectedBytes, signal);
    await rename(partPath, destination);
  } finally {
    await rm(partPath, { force: true }).catch(() => {});
  }
}

async function locateExtractedServerBinary(unpackedDir: string): Promise<string> {
  // Walks only the single runtime archive unpacked in a fresh temporary directory.
  const entries = await readdir(unpackedDir, { recursive: true, withFileTypes: true });
  const matches = entries.filter(entry => entry.name === SERVER_BINARY_NAME && entry.isFile());
  if (matches.length !== 1 || matches[0] === undefined) {
    throw new Error("Unpacked runtime archive did not contain exactly one llama-server executable");
  }
  return join(matches[0].parentPath, matches[0].name);
}

export async function installLlamaRuntimeArchive(
  root: string,
  scratchDirectory: string,
  pin: RuntimeReleasePin,
  signal: AbortSignal,
): Promise<void> {
  const resolvedRoot = resolve(root);
  const binDir = resolve(resolvedRoot, "backend", "bin");
  ensureInsideRoot(resolvedRoot, binDir);
  await mkdir(scratchDirectory, { recursive: true });
  const archiveWorkDir = await mkdtemp(join(scratchDirectory, "llama-runtime-"));
  try {
    const archivePath = join(archiveWorkDir, pin.asset);
    await downloadVerifiedFile(
      `${RELEASE_DOWNLOAD}/${pin.build}/${pin.asset}`,
      archivePath,
      pin.sha256,
      null,
      signal,
    );
    const unpackedDir = join(archiveWorkDir, "unpacked");
    await mkdir(unpackedDir, { recursive: true });
    await runExternalTool(
      ["tar", "-xzf", archivePath, "-C", unpackedDir],
      signal,
      "Failed to unpack the verified llama.cpp archive",
    );
    const serverBinary = await locateExtractedServerBinary(unpackedDir);
    await chmod(serverBinary, 0o755);
    await rm(binDir, { recursive: true, force: true });
    await cp(dirname(serverBinary), binDir, { recursive: true, verbatimSymlinks: true });
  } finally {
    await rm(archiveWorkDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function ensureDeclaredModelAssets(
  root: string,
  files: readonly DeclaredModelAsset[],
  signal: AbortSignal,
  downloadMissing: boolean,
): Promise<void> {
  const resolvedRoot = resolve(root);
  for (const asset of files) {
    signal.throwIfAborted();
    const target = resolve(resolvedRoot, "backend", "models", asset.file);
    ensureInsideRoot(resolvedRoot, target);
    const existing = await lstat(target, { throwIfNoEntry: false });
    if (existing === undefined && downloadMissing) {
      await downloadVerifiedFile(
        `${HUB_ORIGIN}/${asset.repo}/resolve/${asset.revision}/${asset.file}?download=true`,
        target,
        asset.sha256,
        asset.byte_count,
        signal,
      );
    } else {
      await verifyLocalFileDigest(target, asset.sha256, asset.byte_count, signal);
    }
  }
}

export async function verifyDeclaredModelWeights(
  root: string,
  selected: SelectedEvaluationModel,
  signal: AbortSignal,
): Promise<void> {
  await ensureDeclaredModelAssets(root, selected.files, signal, false);
}
