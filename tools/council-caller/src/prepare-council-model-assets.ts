/** Prepare and prove the exact model files and archive named by an admitted Council cell. */
import { createHash } from "node:crypto";
import { chmod, cp, lstat, mkdir, mkdtemp, open, readdir, realpath, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { COUNCIL_DIRECTORY, ensureCouncilDirectory } from "@idhazh/serve-pipeline-apis/council-files";
import type { CouncilModelAsset, CouncilModelPreset } from "./bind-council-model";
import { loadCouncilCell } from "./load-council-cell";
import { readCouncilRuntimeRelease } from "./read-council-runtime-release";
import { verifyCouncilWork } from "./verify-council-work";

const MODELS = "backend/models";
const SCRATCH_NAME = "native-assets";
const RUNTIME_SCRATCH = `${COUNCIL_DIRECTORY}/${SCRATCH_NAME}`;
const ARCHIVE = "llama.tar.gz";
const SERVER = "llama-server";
type RuntimeArchive = ReturnType<typeof readCouncilRuntimeRelease>;
type Integrity = Pick<CouncilModelAsset, "byte_count"> & { sha256: string | null };

// These keep the existing model download deadline, retry count and slow-transfer floor.
const CONNECT_SECONDS = 60;
const TRANSFER_SECONDS = 1_800;
const DOWNLOAD_RETRIES = 2;
const MIN_BYTES_PER_SECOND = 1_000_000;
const RELEASE_DOWNLOAD = "https://github.com/ggml-org/llama.cpp/releases/download";

export function councilModelCacheKey(files: readonly CouncilModelAsset[], build: string): string {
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

async function runAssetCommand(argv: [string, ...string[]], signal: AbortSignal, failure: string) {
  const command = Bun.which(argv[0]);
  if (command === null) throw new Error(`${argv[0]} is not installed for Council model setup`);
  const child = Bun.spawn([command, ...argv.slice(1)], {
    env: {}, stdin: "ignore", stdout: "ignore", stderr: "ignore", signal,
  });
  const code = await child.exited;
  signal.throwIfAborted();
  if (code !== 0) throw new Error(failure);
}

async function downloadAsset(url: string, target: string, label: string, expected: Integrity, signal: AbortSignal) {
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
    ], signal, `Could not download ${label}`);
    await verifyAsset(part, label, expected, signal);
    await rename(part, target);
  } finally {
    await rm(part, { force: true });
  }
}

export async function verifyCouncilWeights(
  root: string, files: readonly CouncilModelAsset[], signal: AbortSignal, downloadMissing = false,
) {
  const paths: string[] = [];
  for (const asset of files) {
    signal.throwIfAborted();
    const parts = `${MODELS}/${asset.file}`.split("/");
    const name = parts.pop()!;
    const directory = await ensureCouncilDirectory(root, parts.join("/"));
    const path = join(directory, name);
    if (downloadMissing && (await lstat(path, { throwIfNoEntry: false })) === undefined) {
      await downloadAsset(`https://huggingface.co/${asset.repo}/resolve/${asset.revision}/${asset.file}?download=true`,
        path, asset.file, asset, signal);
    } else {
      await verifyAsset(path, asset.file, asset, signal);
    }
    paths.push(await realpath(path));
  }
  return paths;
}

async function archiveServer(directory: string): Promise<string> {
  // This walks only the verified archive unpacked for this cell, not a growing tree in the checkout.
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  const binaries = entries.filter(entry => entry.name === SERVER && entry.isFile());
  const [binary] = binaries;
  if (binaries.length !== 1 || binary === undefined) throw new Error("Selected runtime must contain one regular llama-server");
  return join(binary.parentPath, binary.name);
}

export async function withVerifiedCouncilRuntime<Result>(input: {
  archive: string; pin: RuntimeArchive; scratch: string; signal: AbortSignal; use: (binary: string) => Promise<Result>;
}) {
  const { archive, pin, scratch, signal, use } = input;
  await verifyAsset(archive, "Selected llama.cpp archive", pin, signal);
  const work = await mkdtemp(join(scratch, "runtime-"));
  try {
    const unpacked = join(work, "unpacked");
    const verified = join(work, "verified");
    await mkdir(unpacked);
    await runAssetCommand(["tar", "-xzf", archive, "-C", unpacked], signal, "Could not unpack the selected llama.cpp runtime");
    await rename(dirname(await archiveServer(unpacked)), verified);
    const binary = join(verified, SERVER);
    await chmod(binary, 0o755);
    return await use(binary);
  } finally {
    try { await rm(work, { recursive: true, force: true }); }
    catch { console.error("::warning title=Council model setup::Could not remove the private runtime extraction"); }
  }
}

export function installCouncilRuntimeCache(input: {
  root: string; archive: string; pin: RuntimeArchive; scratch: string; signal: AbortSignal;
}) {
  return withVerifiedCouncilRuntime({
    ...input, use: async binary => {
      const parent = await ensureCouncilDirectory(input.root, "backend");
      const destination = join(parent, "bin");
      await rm(destination, { recursive: true, force: true });
      await cp(dirname(binary), destination, { recursive: true, verbatimSymlinks: true });
    },
  });
}

export function councilModelFiles(preset: CouncilModelPreset) {
  return [preset, ...preset.companion_files];
}

export async function councilRuntimeScratch(root: string) {
  const scratch = await ensureCouncilDirectory(root, RUNTIME_SCRATCH);
  return { scratch, archive: join(scratch, ARCHIVE) };
}

async function prepareCouncilModelAssets(verb: "describe" | "fetch", root: string, env: NodeJS.ProcessEnv, signal: AbortSignal) {
  const admitted = await loadCouncilCell(root, env);
  if (admitted.preset === null) throw new Error("Only a model-running Council cell may prepare assets");
  await verifyCouncilWork({ root, admitted, signal });
  const pin = readCouncilRuntimeRelease(env);
  const files = councilModelFiles(admitted.preset);
  if (verb === "describe") {
    process.stdout.write(`cache_key=${councilModelCacheKey(files, pin.build)}\n`);
    return;
  }
  const parent = await ensureCouncilDirectory(root, COUNCIL_DIRECTORY);
  await mkdir(join(parent, SCRATCH_NAME), { mode: 0o700 });
  const { scratch, archive } = await councilRuntimeScratch(root);
  await downloadAsset(`${RELEASE_DOWNLOAD}/${pin.build}/${pin.asset}`, archive, "Selected llama.cpp archive", pin, signal);
  await verifyCouncilWeights(root, files, signal, true);
  if (env.COUNCIL_MODEL_CACHE_HIT !== "true") {
    await installCouncilRuntimeCache({ root, archive, pin, scratch, signal });
  }
}

if (import.meta.main) {
  const cancellation = new AbortController();
  const stop = () => cancellation.abort();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    const [verb] = Bun.argv.slice(2);
    if (verb !== "describe" && verb !== "fetch") throw new Error("Expected describe or fetch");
    await prepareCouncilModelAssets(verb, process.cwd(), process.env, cancellation.signal);
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    console.error(`Council model setup refused: ${typeof code === "string" ? code : error instanceof Error ? error.message : "unknown failure"}`);
    process.exitCode = 2;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
