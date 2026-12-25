/** How does a job resolve, verify, and record local faithfulness model assets without Python? */
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { z } from "zod";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { AssetReceipt, EVALUATE_VERSION } from "../src/declare-faithfulness-api";
import {
  DEFAULT_FAITHFULNESS_SETTINGS_PATH,
  loadFaithfulnessSettings,
} from "../src/load-faithfulness-settings";
import { verifyFaithfulnessWeightFiles } from "../src/verify-faithfulness-weights";

const HUB_ORIGIN = "https://huggingface.co";
const ASSET_DIRECTORY = "backend/var/faithfulness-scorer";
const MANIFEST_NAME = "verified-assets.json";
const DEFAULT_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

const SiblingMetadataSchema = z.object({
  rfilename: z.string().min(1),
  blobId: z.string().regex(/^[0-9a-f]{40}$/),
  size: z.int().positive(),
  lfs: z.object({
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    size: z.int().positive(),
  }).optional(),
});

const ModelMetadataSchema = z.object({
  sha: z.string().regex(/^[0-9a-f]{40}$/),
  siblings: z.array(SiblingMetadataSchema).min(1),
});

interface ResolvedRemoteArtifact {
  commit: string;
  size: number;
  blobId: string;
  lfsSha256?: string;
}

interface VerifiedLocalArtifact {
  path: string;
  commit: string;
  sha256: string;
}

function ensureInside(parent: string, target: string): void {
  const rel = relative(parent, target);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error("Downloaded faithfulness artifact escaped the cache directory");
  }
}

async function hashLocalArtifact(
  filePath: string,
  expectedSize: number,
): Promise<{ sha256: string; gitBlobSha1: string }> {
  const sha256 = createHash("sha256");
  const gitBlobSha1 = createHash("sha1");
  gitBlobSha1.update(`blob ${expectedSize}\0`, "ascii");
  let bytesRead = 0;
  for await (const chunk of createReadStream(filePath)) {
    const buf = chunk instanceof Buffer ? chunk : Buffer.from(chunk);
    bytesRead += buf.byteLength;
    if (bytesRead > expectedSize) {
      throw new Error("Faithfulness artifact exceeded its declared byte count");
    }
    sha256.update(buf);
    gitBlobSha1.update(buf);
  }
  if (bytesRead !== expectedSize) {
    throw new Error("Faithfulness artifact byte count did not match its metadata");
  }
  return { sha256: sha256.digest("hex"), gitBlobSha1: gitBlobSha1.digest("hex") };
}

async function fetchArtifactMetadata(
  repo: string,
  filename: string,
  limitBytes: number,
  timeoutMs: number,
  origin = HUB_ORIGIN,
): Promise<ResolvedRemoteArtifact> {
  const response = await fetch(`${origin}/api/models/${repo}?blobs=true`, {
    signal: AbortSignal.timeout(timeoutMs),
    credentials: "omit",
    redirect: "error",
    headers: { Accept: "application/json" },
  });
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new Error(`Failed to fetch faithfulness metadata for ${repo} (HTTP ${response.status})`);
  }
  const parsed = ModelMetadataSchema.parse(await response.json());
  const sibling = parsed.siblings.find(entry => entry.rfilename === filename);
  if (sibling === undefined || sibling.size > limitBytes) {
    throw new Error("Missing or out-of-bounds faithfulness artifact metadata");
  }
  if (sibling.lfs !== undefined && sibling.lfs.size !== sibling.size) {
    throw new Error("Inconsistent LFS byte count in faithfulness artifact metadata");
  }
  return {
    commit: parsed.sha,
    size: sibling.size,
    blobId: sibling.blobId,
    ...(sibling.lfs === undefined ? {} : { lfsSha256: sibling.lfs.sha256 }),
  };
}

function matchesPublishedDigest(
  hashes: { sha256: string; gitBlobSha1: string },
  metadata: ResolvedRemoteArtifact,
): boolean {
  return metadata.lfsSha256 !== undefined
    ? hashes.sha256 === metadata.lfsSha256
    : hashes.gitBlobSha1 === metadata.blobId;
}

export async function downloadVerifiedArtifact(input: {
  repo: string;
  filename: string;
  cacheRoot: string;
  limitBytes: number;
  timeoutMs: number;
  origin?: string;
}): Promise<VerifiedLocalArtifact> {
  const origin = input.origin ?? HUB_ORIGIN;
  const metadata = await fetchArtifactMetadata(
    input.repo, input.filename, input.limitBytes, input.timeoutMs, origin,
  );
  const resolvedCache = resolve(input.cacheRoot);
  const destination = resolve(resolvedCache, input.repo, metadata.commit, input.filename);
  ensureInside(resolvedCache, destination);

  try {
    const existing = await stat(destination);
    if (existing.isFile() && existing.size === metadata.size) {
      const hashes = await hashLocalArtifact(destination, metadata.size);
      if (matchesPublishedDigest(hashes, metadata)) {
        const canonical = await realpath(destination);
        ensureInside(await realpath(resolvedCache), canonical);
        return { path: canonical, commit: metadata.commit, sha256: hashes.sha256 };
      }
    }
  } catch {
    // Cache miss or corrupt entry falls through to a fresh verified download.
  }

  await mkdir(dirname(destination), { recursive: true });
  const tempPath = `${destination}.tmp-${randomUUID()}`;
  const signal = AbortSignal.timeout(input.timeoutMs);
  try {
    const response = await fetch(
      `${origin}/${input.repo}/resolve/${metadata.commit}/${input.filename}`,
      {
        signal,
        credentials: "omit",
        headers: { "Accept-Encoding": "identity" },
      },
    );
    if (response.status !== 200 || response.body === null) {
      await response.body?.cancel();
      throw new Error(`Failed to download ${input.repo}/${input.filename} (HTTP ${response.status})`);
    }
    const sha256 = createHash("sha256");
    const gitBlobSha1 = createHash("sha1");
    gitBlobSha1.update(`blob ${metadata.size}\0`, "ascii");
    let receivedBytes = 0;

    await pipeline(
      response.body,
      async function* (source: AsyncIterable<Uint8Array>) {
        for await (const chunk of source) {
          receivedBytes += chunk.byteLength;
          if (receivedBytes > metadata.size || receivedBytes > input.limitBytes) {
            throw new Error("Downloaded faithfulness artifact exceeded its declared byte bound");
          }
          sha256.update(chunk);
          gitBlobSha1.update(chunk);
          yield chunk;
        }
      },
      createWriteStream(tempPath, { flags: "wx", mode: 0o600 }),
      { signal },
    );

    if (receivedBytes !== metadata.size) {
      throw new Error("Downloaded faithfulness artifact does not match its metadata size");
    }
    const hashes = { sha256: sha256.digest("hex"), gitBlobSha1: gitBlobSha1.digest("hex") };
    if (!matchesPublishedDigest(hashes, metadata)) {
      throw new Error("Downloaded faithfulness artifact checksum did not match");
    }
    await rename(tempPath, destination);
    const canonical = await realpath(destination);
    ensureInside(await realpath(resolvedCache), canonical);
    return { path: canonical, commit: metadata.commit, sha256: hashes.sha256 };
  } finally {
    await rm(tempPath, { force: true }).catch(() => {});
  }
}

async function writeJsonAtomic(destination: string, content: string): Promise<void> {
  await mkdir(dirname(destination), { recursive: true });
  const tempPath = `${destination}.tmp-${randomUUID()}`;
  try {
    await writeFile(tempPath, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
    await rename(tempPath, destination);
  } finally {
    await rm(tempPath, { force: true }).catch(() => {});
  }
}

export async function prepareFaithfulnessAssets(options?: {
  root?: string;
  settingsPath?: string;
  origin?: string;
}): Promise<string> {
  const root = await realpath(resolve(options?.root ?? DEFAULT_ROOT));
  const settings = await loadFaithfulnessSettings(
    root,
    options?.settingsPath ?? DEFAULT_FAITHFULNESS_SETTINGS_PATH,
  );
  const directory = resolve(root, ASSET_DIRECTORY);
  const cacheRoot = join(directory, "hub");
  await mkdir(cacheRoot, { recursive: true });
  const timeoutMs = settings.metadata_timeout_seconds * 1000;

  const graph = await downloadVerifiedArtifact({
    repo: settings.conversion,
    filename: "model.onnx",
    cacheRoot,
    limitBytes: settings.max_artifact_bytes,
    timeoutMs,
    origin: options?.origin,
  });
  const weights = await downloadVerifiedArtifact({
    repo: settings.checkpoint,
    filename: "model.safetensors",
    cacheRoot,
    limitBytes: settings.max_artifact_bytes,
    timeoutMs,
    origin: options?.origin,
  });
  await verifyFaithfulnessWeightFiles(graph.path, weights.path, settings.execution.threads);

  const tokenizer = await downloadVerifiedArtifact({
    repo: settings.foundation,
    filename: "tokenizer.json",
    cacheRoot,
    limitBytes: settings.max_tokenizer_bytes,
    timeoutMs,
    origin: options?.origin,
  });

  const toPosixRelative = (target: string) => relative(root, target).replaceAll("\\", "/");
  const receipt = AssetReceipt.parse({
    version: EVALUATE_VERSION,
    checkpoint: settings.checkpoint,
    conversion: settings.conversion,
    foundation: settings.foundation,
    graph: toPosixRelative(graph.path),
    tokenizer: toPosixRelative(tokenizer.path),
    revision: weights.commit,
    conversion_revision: graph.commit,
    foundation_revision: tokenizer.commit,
    weights_sha256: weights.sha256,
    graph_sha256: graph.sha256,
    tokenizer_sha256: tokenizer.sha256,
    execution: {
      threads: settings.execution.threads,
      max_request_bytes: settings.execution.max_request_bytes,
      request_timeout_ms: settings.execution.request_timeout_ms,
    },
  });

  const manifestPath = join(directory, MANIFEST_NAME);
  await writeJsonAtomic(manifestPath, `${JSON.stringify(receipt, null, 2)}\n`);
  return toPosixRelative(manifestPath);
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({
      args: Bun.argv.slice(2),
      options: {
        root: { type: "string" },
        settings: { type: "string" },
      },
      strict: true,
    });
    const manifest = await prepareFaithfulnessAssets({
      root: values.root,
      settingsPath: values.settings,
    });
    process.stdout.write(`${manifest}\n`);
  } catch (error) {
    writeLogLine(error instanceof Error ? error.message : "Faithfulness asset preparation failed");
    process.exitCode = 1;
  }
}
