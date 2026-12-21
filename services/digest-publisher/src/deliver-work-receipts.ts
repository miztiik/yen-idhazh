/** How can verified Work files publish without rerunning Work or trusting a stale inventory? */
import { createHash } from "node:crypto";
import { lstat, open, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import {
  calculatePushBackoffMs, PreparedBatchDeliveryError, PushRetrySchema, commitPreparedBatch, permitsDeliveryTarget,
} from "@idhazh/data-delivery";
import type { PushRetry } from "@idhazh/data-delivery";
import { DateStampSchema } from "@idhazh/common-contracts";
import { WriterIdentitySchema } from "@idhazh/common-contracts/schemas/envelope";
import type { z } from "zod";
import { checkControl, checkNamedCount, namedPath } from "./publisher-base-git";
import type { PublisherBaseControl, PublisherBaseLimits } from "./publisher-base-git";
import { PublisherBaseSnapshot } from "./publisher-base-snapshot";
import type { PublisherPermissions } from "./publisher-base-snapshot";
import { upsertPublicationStateEntries } from "./upsert-publication-state-entries";
import { stageOutput, validateReceipts, validateScopes } from "./verify-work-receipts";
import type { WorkDeliveryReceipt, WorkWriteScope } from "./verify-work-receipts";

const INVENTORY_PATH = "frontend/public/publication.json";

type VerifiedSource = { sourcePath: string; fileSha256: string };

function isWithin(root: string, target: string): boolean {
  const path = relative(root, target);
  return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

async function readVerifiedSource(input: {
  root: string;
  source: VerifiedSource;
  control: PublisherBaseControl;
  maxFileBytes: number;
}): Promise<Buffer> {
  namedPath(input.source.sourcePath);
  const root = await realpath(input.root);
  let current = root;
  const parts = input.source.sourcePath.split("/");
  for (const [index, part] of parts.entries()) {
    checkControl(input.control);
    current = join(current, part);
    const info = await lstat(current);
    if (info.isSymbolicLink() || !(index === parts.length - 1 ? info.isFile() : info.isDirectory())) {
      throw new Error(`Work receipt source is not a plain file: ${input.source.sourcePath}`);
    }
    if (index === parts.length - 1 && info.size > input.maxFileBytes) {
      throw new Error(`Work receipt source exceeds limit: ${input.source.sourcePath}`);
    }
  }
  if (!isWithin(root, await realpath(current))) throw new Error("Work receipt source escapes its root");
  const file = await open(current, "r");
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > input.maxFileBytes) throw new Error("Work receipt source exceeds limit");
    const bytes = Buffer.alloc(info.size + 1);
    let length = 0;
    while (length < bytes.length) {
      checkControl(input.control);
      const read = await file.read(bytes, length, bytes.length - length, length);
      if (read.bytesRead === 0) break;
      length += read.bytesRead;
    }
    if (length !== info.size) throw new Error("Work receipt source changed while reading");
    const result = bytes.subarray(0, length);
    if (createHash("sha256").update(result).digest("hex") !== input.source.fileSha256) {
      throw new Error(`Work receipt bytes disagree with their SHA-256: ${input.source.sourcePath}`);
    }
    return result;
  } finally {
    await file.close();
  }
}

async function verifySources(input: {
  sourceRoot: string;
  files: readonly WorkDeliveryReceipt[];
  control: PublisherBaseControl;
  limits: PublisherBaseLimits;
}): Promise<Map<string, Buffer>> {
  const sourceBytes = new Map<string, Buffer>();
  const sourceDigests = new Map<string, string>();
  let total = 0;
  async function get(source: VerifiedSource): Promise<Buffer> {
    const knownDigest = sourceDigests.get(source.sourcePath);
    if (knownDigest !== undefined && knownDigest !== source.fileSha256) {
      throw new Error(`Conflicting Work receipt hashes for ${source.sourcePath}`);
    }
    sourceDigests.set(source.sourcePath, source.fileSha256);
    const known = sourceBytes.get(source.sourcePath);
    if (known !== undefined) return known;
    const bytes = await readVerifiedSource({
      root: input.sourceRoot, source, control: input.control, maxFileBytes: input.limits.maxFileBytes,
    });
    total += bytes.length;
    if (total > input.limits.maxTotalBytes) throw new Error("Work receipt sources exceed total limit");
    sourceBytes.set(source.sourcePath, bytes);
    return bytes;
  }
  const filesByTarget = new Map<string, Buffer>();
  for (const file of input.files) filesByTarget.set(file.targetPath, await get(file));
  return filesByTarget;
}

/** Publishes already completed Work files and rebuilds only publication inventory after a moved base. */
export async function deliverWorkReceipts(input: {
  repository: string;
  sourceRoot: string;
  scratchParent: string;
  control: PublisherBaseControl;
  limits: PublisherBaseLimits;
  committer: { name: string; email: string };
  message: string;
  retry: PushRetry;
  job: z.infer<typeof WriterIdentitySchema>;
  date: string;
  scopes: readonly WorkWriteScope[];
  receipts: readonly WorkDeliveryReceipt[];
}) {
  const retry = PushRetrySchema.parse(input.retry);
  const budgetSeconds = retry.deadline_seconds.work ?? retry.deadline_seconds.default;
  if (budgetSeconds === undefined || !Number.isFinite(budgetSeconds * 1000)) {
    throw new Error("Work delivery deadline is invalid");
  }
  const control = {
    ...input.control, deadline: Math.min(input.control.deadline, performance.now() + budgetSeconds * 1000),
  };
  checkControl(control);
  if (!isAbsolute(input.sourceRoot)) throw new Error("Work source root must be absolute");
  const job = WriterIdentitySchema.parse(input.job);
  const scopes = validateScopes(input.scopes, job);
  const files = validateReceipts(input.receipts, job, DateStampSchema.parse(input.date));
  const scopeByName = new Map(scopes.map(scope => [scope.name, scope]));
  for (const file of files) {
    const scope = scopeByName.get(file.scope);
    if (!scope || !isDeepStrictEqual(file.writer, scope.writer)
      || !permitsDeliveryTarget(file.targetPath, scope.paths)
      || scopes.filter(candidate => permitsDeliveryTarget(file.targetPath, candidate.paths)).length !== 1) {
      throw new Error(`Work output is outside one independent write scope: ${file.targetPath}`);
    }
  }
  const writePaths = files.map(file => file.targetPath);
  checkNamedCount([...writePaths, INVENTORY_PATH], input.limits);
  const filesByTarget = await verifySources({
    sourceRoot: input.sourceRoot, files, control, limits: input.limits,
  });
  const addPaths = [...new Set(scopes.flatMap(scope => scope.paths))];
  const permissions: PublisherPermissions = { add: addPaths, replace: [INVENTORY_PATH], delete: [] };
  const stateByteCounts = Object.fromEntries(
    [...filesByTarget].map(([path, bytes]) => [path.slice("state/".length), bytes.length]),
  );
  let baseMoves = 0;
  for (;;) {
    const snapshot = await PublisherBaseSnapshot.create({
      repository: input.repository,
      scratchParent: input.scratchParent,
      control,
      limits: input.limits,
    });
    let baseMoved: PreparedBatchDeliveryError;
    try {
      const inventoryFile = (await snapshot.readNamed([INVENTORY_PATH])).get(INVENTORY_PATH);
      if (inventoryFile === undefined || inventoryFile === null) {
        throw new Error("Fetched main has no named publication inventory");
      }
      const updatedInventory = upsertPublicationStateEntries(
        new TextDecoder("utf-8", { fatal: true }).decode(inventoryFile.bytes),
        stateByteCounts,
      );
      if (updatedInventory.length > input.limits.maxFileBytes) {
        throw new Error("Updated publication inventory exceeds file limit");
      }
      for (const [path, bytes] of filesByTarget) await stageOutput(snapshot.outputRoot, path, bytes);
      await stageOutput(snapshot.outputRoot, INVENTORY_PATH, updatedInventory);
      const batch = await snapshot.prepare({
        writes: [
          ...writePaths.map(path => ({ kind: "add" as const, path, sourcePath: path })),
          { kind: "replace" as const, path: INVENTORY_PATH, sourcePath: INVENTORY_PATH },
        ],
        deletions: [],
        permissions,
      });
      const result = await commitPreparedBatch({
        repository: input.repository,
        sourceRoot: snapshot.outputRoot,
        permittedPaths: [...addPaths, INVENTORY_PATH],
        batch,
        committer: input.committer,
        message: input.message,
        remainingDeadlineSeconds: checkControl(control) / 1000,
      }, control.signal === undefined ? {} : { signal: control.signal });
      return { ...result, baseMoves };
    } catch (error) {
      if (!(error instanceof PreparedBatchDeliveryError) || error.code !== "base_moved") throw error;
      baseMoved = error;
    } finally {
      await snapshot.dispose();
    }
    baseMoves++;
    // Work shards losing the same race should not all retry at the same instant.
    const backoff = Math.ceil(calculatePushBackoffMs(retry, baseMoves) * (0.5 + Math.random()));
    control.signal?.throwIfAborted();
    if (backoff >= control.deadline - performance.now()) throw baseMoved;
    await sleep(backoff, undefined, control.signal === undefined ? undefined : { signal: control.signal });
  }
}
