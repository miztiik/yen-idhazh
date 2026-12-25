/** Publish completed files without modifying the caller's Git worktree. */
import { createHash, randomUUID } from "node:crypto";
import { chmod, lstat, link, mkdir, mkdtemp, readFile, realpath, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import { calculateConfirmationDeadline } from "./calculate-confirmation-deadline";
import { calculatePushBackoffMs } from "./calculate-push-backoff";
import { stopOwnedProcess } from "./stop-owned-process";
import {
  CommitPreparedBatchInputSchema,
  CommitPreparedBatchResultSchema,
  DELIVERY_FILE_MODE,
  SafePersistDataInputSchema,
  SafePersistDataResultSchema,
} from "./safe-persist-data-contract";
import type {
  CommitPreparedBatchInput, CommitPreparedBatchResult, PreparedBatchOperation, PushRetry, SafePersistDataCommitter,
  SafePersistDataInput, SafePersistDataResult, VerifiedDeliveryBatch,
} from "./safe-persist-data-contract";

type DeliveryErrorCode = "integrity-refused" | "delivery-failed" | "stale" | "lost" | "push-refused";

export class SafePersistDataError extends Error {
  constructor(
    message: string,
    readonly code: DeliveryErrorCode,
    readonly paths: readonly string[] = [],
  ) {
    super(message);
    this.name = "SafePersistDataError";
  }
}

export type PreparedBatchDeliveryErrorCode =
  | "base_moved"
  | "cancelled"
  | "integrity-refused"
  | "lost"
  | "unconfirmed"
  | "delivery-failed";

export class PreparedBatchDeliveryError extends Error {
  constructor(
    message: string,
    readonly code: PreparedBatchDeliveryErrorCode,
    readonly observedTip: string | null,
    readonly pushCount: number,
    readonly paths: readonly string[] = [],
    readonly candidateCommit: string | null = null,
  ) {
    super(message);
    this.name = "PreparedBatchDeliveryError";
  }
}

type FileMapping = SafePersistDataInput["files"][number];
type CheckedFile = FileMapping & { bytes: Uint8Array };
type VerifiedFile = VerifiedDeliveryBatch["files"][number];
type ReplacementBaseline = Exclude<VerifiedFile["replacement_baseline"], undefined>;

type TreeEntry = {
  mode: string;
  type: string;
  oid: string;
};

type GitResult = {
  stdout: Uint8Array;
  stderr: string;
  code: number;
};

type GitOptions = {
  index?: string;
  input?: Uint8Array;
  timeout?: number;
  literalPaths?: boolean;
  identity?: SafePersistDataCommitter;
  onSpawn?: () => void;
  signal?: AbortSignal | undefined;
  porcelain?: boolean | undefined;
};

const MAIN_REF = "refs/heads/main";
const PROCESS_STOP_MILLISECONDS = 30_000;
// Keep literal path arguments under the command-line limit on Windows as well.
const TREE_PATH_BATCH_BYTES = 16_000;
const GIT_ENVIRONMENT_KEYS = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_COMMON_DIR",
  "GIT_INDEX_FILE",
  "GIT_INDEX_VERSION",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_PREFIX",
] as const;

class PreparedBatchCancelled extends Error {
  constructor() {
    super("Prepared batch cancelled");
  }
}

function checkCancellation(signal?: AbortSignal): void {
  if (signal?.aborted) throw new PreparedBatchCancelled();
}

function isWithin(root: string, target: string): boolean {
  const path = relative(root, target);
  return path === "" || (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path));
}

function absoluteRoot(value: string, name: string): void {
  if (!isAbsolute(value)) {
    throw new SafePersistDataError(`${name} must be an absolute path`, "integrity-refused");
  }
}

async function checkedSourcePath(root: string, path: string): Promise<string> {
  let current = root;
  const parts = path.split("/");
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const info = await lstat(current);
    if (info.isSymbolicLink() || !(index === parts.length - 1 ? info.isFile() : info.isDirectory())) {
      throw new SafePersistDataError("Completed output contains a symlink or non-file parent", "integrity-refused", [path]);
    }
    if (index === parts.length - 1 && process.platform !== "win32" && (info.mode & 0o111) !== 0) {
      throw new SafePersistDataError("Completed output is executable", "integrity-refused", [path]);
    }
  }
  const actual = await realpath(current);
  if (!isWithin(root, actual)) {
    throw new SafePersistDataError("Completed output escapes its source root", "integrity-refused", [path]);
  }
  return current;
}

async function checkedSource(root: string, file: FileMapping): Promise<Uint8Array> {
  return readFile(await checkedSourcePath(root, file.sourcePath));
}

function gitEnvironment(index?: string, literalPaths = true, identity?: SafePersistDataCommitter): Record<string, string | undefined> {
  const environment: Record<string, string | undefined> = {
    ...process.env, GIT_LITERAL_PATHSPECS: "1", GIT_NO_REPLACE_OBJECTS: "1",
  };
  for (const key of GIT_ENVIRONMENT_KEYS) delete environment[key];
  if (!literalPaths) delete environment.GIT_LITERAL_PATHSPECS;
  if (index !== undefined) environment.GIT_INDEX_FILE = index;
  if (identity !== undefined) {
    environment.GIT_AUTHOR_NAME = identity.name;
    environment.GIT_AUTHOR_EMAIL = identity.email;
    environment.GIT_COMMITTER_NAME = identity.name;
    environment.GIT_COMMITTER_EMAIL = identity.email;
  }
  return environment;
}

async function runGit(
  repository: string,
  args: string[],
  options: GitOptions = {},
): Promise<GitResult> {
  checkCancellation(options.signal);
  const env = gitEnvironment(options.index, options.literalPaths ?? true, options.identity);
  if (options.porcelain) env.LC_ALL = "C";
  const child = Bun.spawn(["git", ...args], {
    cwd: repository,
    env,
    stdout: "pipe",
    stderr: "pipe",
    stdin: options.input === undefined ? "ignore" : "pipe",
    ...(options.timeout === undefined ? {} : { timeout: options.timeout }),
    ...(options.signal === undefined || process.platform === "win32" ? {} : { detached: true }),
  });
  options.onSpawn?.();
  let stopping: Promise<void> | undefined;
  let stopError: unknown;
  const stop = () => {
    stopping ??= stopOwnedProcess(child, PROCESS_STOP_MILLISECONDS).catch((error: unknown) => {
      stopError = error;
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    });
  };
  options.signal?.addEventListener("abort", stop, { once: true });
  if (options.signal?.aborted) stop();
  try {
    if (options.input !== undefined) {
      if (child.stdin === null || child.stdin === undefined) {
        throw new SafePersistDataError("Git input pipe is unavailable", "delivery-failed");
      }
      child.stdin.write(options.input);
      child.stdin.end();
    }
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).arrayBuffer(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    if (stopping !== undefined) await stopping;
    if (stopError !== undefined) throw stopError;
    checkCancellation(options.signal);
    return { stdout: new Uint8Array(stdout), stderr, code };
  } finally {
    options.signal?.removeEventListener("abort", stop);
    if (stopping !== undefined) await stopping;
  }
}

async function requiredGit(
  repository: string,
  args: string[],
  options: GitOptions = {},
): Promise<string> {
  const result = await runGit(repository, args, options);
  if (result.code !== 0) {
    const detail = args[0] === "fetch" || args[0] === "push" ? "" : `: ${result.stderr.trim()}`;
    throw new SafePersistDataError(`Git ${args[0] ?? "operation"} failed${detail}`, "delivery-failed");
  }
  return new TextDecoder().decode(result.stdout).trim();
}

async function requiredGitOutput(
  repository: string,
  args: string[],
  options: GitOptions = {},
): Promise<string> {
  const result = await runGit(repository, args, options);
  if (result.code !== 0) {
    const detail = args[0] === "fetch" || args[0] === "push" ? "" : `: ${result.stderr.trim()}`;
    throw new SafePersistDataError(`Git ${args[0] ?? "operation"} failed${detail}`, "delivery-failed");
  }
  return new TextDecoder().decode(result.stdout);
}

async function fetchMain(repository: string, timeout: number, signal?: AbortSignal): Promise<string> {
  const reference = `refs/data-delivery-fetch/${randomUUID()}`;
  try {
    await requiredGit(repository, ["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "--refmap=",
      "origin", `${MAIN_REF}:${reference}`], { timeout, signal });
    return await requiredGit(repository, ["rev-parse", "--verify", reference], { timeout, signal });
  } finally {
    await requiredGit(repository, ["update-ref", "--no-deref", "-d", reference], { timeout });
  }
}

async function treeEntries(
  repository: string,
  tree: string,
  paths: string[],
  timeout: number,
  signal?: AbortSignal,
): Promise<Map<string, TreeEntry>> {
  const requested = [...new Set(paths)];
  if (requested.length === 0) return new Map();
  const input = new TextEncoder().encode(requested.map(path => `${tree}:${path}\n`).join(""));
  const listed = await requiredGitOutput(repository, ["cat-file", "--batch-check=%(objectname) %(objecttype)"], {
    input, timeout, signal,
  });
  const rows = listed.split(/\r?\n/);
  if (rows.at(-1) === "") rows.pop();
  if (rows.length !== requested.length) {
    throw new SafePersistDataError("Git returned incomplete named tree metadata", "delivery-failed");
  }
  const entries = new Map<string, TreeEntry>();
  const blobs: { path: string; oid: string }[] = [];
  for (const [index, path] of requested.entries()) {
    const row = rows[index]!;
    if (row === `${tree}:${path} missing`) continue;
    const [oid, type, extra] = row.split(" ");
    if (oid === undefined || type === undefined || extra !== undefined || !/^[a-f0-9]{40,64}$/.test(oid)
      || !["blob", "tree", "commit"].includes(type)) {
      throw new SafePersistDataError("Git returned invalid named tree metadata", "delivery-failed", [path]);
    }
    entries.set(path, {
      mode: type === "tree" ? "040000" : type === "commit" ? "160000" : DELIVERY_FILE_MODE,
      type, oid,
    });
    if (type === "blob") blobs.push({ path, oid });
  }
  if (blobs.length === 0) return entries;
  const blobPaths = blobs.map(({ path }) => path);
  const blobPathSet = new Set(blobPaths);
  const blobListing = await requiredGitOutput(repository, ["ls-tree", "-z", tree, "--", ...blobPaths], { timeout, signal });
  const modes = new Map<string, TreeEntry>();
  for (const row of blobListing.split("\0").filter(Boolean)) {
    const separator = row.indexOf("\t");
    if (separator < 0) {
      throw new SafePersistDataError("Git returned an invalid tree entry", "delivery-failed");
    }
    const path = row.slice(separator + 1);
    const [mode, type, oid] = row.slice(0, separator).split(" ");
    if (!blobPathSet.has(path) || mode === undefined || type !== "blob" || oid === undefined) {
      throw new SafePersistDataError("Git returned an unexpected tree entry", "delivery-failed", [path]);
    }
    modes.set(path, { mode, type, oid });
  }
  for (const { path, oid } of blobs) {
    const entry = modes.get(path);
    if (entry === undefined || entry.oid !== oid) {
      throw new SafePersistDataError("Git returned incomplete named blob metadata", "delivery-failed", [path]);
    }
    entries.set(path, entry);
  }
  return entries;
}

async function verifiedTreeEntries(
  repository: string, tree: string, paths: readonly string[], timeout: number, signal?: AbortSignal,
): Promise<Map<string, TreeEntry>> {
  const levels = new Map<number, string[]>();
  for (const path of new Set(paths)) {
    const depth = path.split("/").length;
    const level = levels.get(depth);
    if (level === undefined) levels.set(depth, [path]);
    else level.push(path);
  }
  const entries = new Map<string, TreeEntry>();
  async function readBatch(batch: string[]) {
    const names = new Set(batch);
    const listed = await requiredGitOutput(repository, ["ls-tree", "-z", tree, "--", ...batch], { timeout, signal });
    for (const line of listed.split("\0").filter(Boolean)) {
      const match = /^(100644|100755|120000|040000|160000) (blob|tree|commit) ([a-f0-9]{40}|[a-f0-9]{64})\t(.+)$/.exec(line);
      if (match === null || !names.delete(match[4]!)) {
        throw new SafePersistDataError("Git returned unexpected named tree metadata", "delivery-failed");
      }
      const [, mode, type, oid, path] = match;
      entries.set(path!, { mode: mode!, type: type!, oid: oid! });
    }
  }
  // A pathspec batch must never contain both a tree and its child: ls-tree then lists siblings.
  for (const level of levels.values()) {
    let batch: string[] = [], bytes = 0;
    for (const path of level) {
      const size = Buffer.byteLength(path) + 1;
      if (batch.length && bytes + size > TREE_PATH_BATCH_BYTES) {
        await readBatch(batch);
        batch = [];
        bytes = 0;
      }
      batch.push(path);
      bytes += size;
    }
    if (batch.length) await readBatch(batch);
  }
  return entries;
}

async function buildGitBlobs(
  repository: string,
  files: readonly FileMapping[],
  sourceRoot: string,
  timeout: number,
  verifiedFiles: ReadonlyMap<string, VerifiedFile>,
): Promise<Map<string, string>> {
  const blobs = new Map<string, string>();
  for (const file of files) {
    const seal = verifiedFiles.get(file.targetPath);
    const bytes = await checkedSource(sourceRoot, file).catch((error: unknown) => {
      if (seal !== undefined && error instanceof Error && "code" in error && error.code === "ENOENT") {
        throw new SafePersistDataError("Verified completed output is missing", "integrity-refused", [file.sourcePath]);
      }
      throw error;
    });
    if (seal !== undefined && createHash("sha256").update(bytes).digest("hex") !== seal.sha256) {
      throw new SafePersistDataError("Completed output SHA-256 does not match the verified batch", "integrity-refused", [file.sourcePath]);
    }
    const blob = await requiredGit(
      repository,
      ["hash-object", "--no-filters", "-w", "--stdin"],
      { input: bytes, timeout },
    );
    blobs.set(file.targetPath, blob);
  }
  return blobs;
}

async function readGitTargets(
  repository: string,
  tree: string,
  files: readonly FileMapping[],
  timeout: number,
  verified = false,
  signal?: AbortSignal,
): Promise<Map<string, TreeEntry>> {
  const names = files.flatMap(file => {
    const parts = file.targetPath.split("/");
    return [
      ...parts.slice(0, -1).map((_part, index) => parts.slice(0, index + 1).join("/")),
      file.targetPath,
    ];
  });
  return (verified ? verifiedTreeEntries : treeEntries)(repository, tree, names, timeout, signal);
}

function hasSafeGitParents(entries: ReadonlyMap<string, TreeEntry>, target: string): boolean {
  const parts = target.split("/");
  for (let count = 1; count < parts.length; count++) {
    const parent = entries.get(parts.slice(0, count).join("/"));
    if (parent !== undefined && (parent.type !== "tree" || parent.mode !== "040000")) {
      return false;
    }
  }
  return true;
}

function checkGitParents(entries: ReadonlyMap<string, TreeEntry>, target: string): void {
  if (!hasSafeGitParents(entries, target)) {
    throw new SafePersistDataError("Completed output parent is not a directory", "integrity-refused", [target]);
  }
}

function matchesPlainBlob(entry: TreeEntry | undefined, oid: string | undefined): boolean {
  return entry !== undefined && entry.mode === DELIVERY_FILE_MODE && entry.type === "blob" && entry.oid === oid;
}

export function matchesBaseline(entry: TreeEntry | undefined, baseline: ReplacementBaseline): boolean {
  return baseline === null ? entry === undefined : entry?.mode === baseline.mode && entry.oid === baseline.oid;
}

function planGitWrites(
  entries: ReadonlyMap<string, TreeEntry>,
  files: readonly FileMapping[],
  blobs: ReadonlyMap<string, string>,
  verifiedFiles: ReadonlyMap<string, VerifiedFile>,
): { writes: FileMapping[]; additions: FileMapping[] } {
  const writes: FileMapping[] = [];
  const additions: FileMapping[] = [];
  for (const file of files) {
    checkGitParents(entries, file.targetPath);
    const existing = entries.get(file.targetPath);
    if (matchesPlainBlob(existing, blobs.get(file.targetPath))) continue;
    const baseline = verifiedFiles.get(file.targetPath)?.replacement_baseline;
    if (baseline !== undefined) {
      if (!matchesBaseline(existing, baseline)) {
        throw new SafePersistDataError("Replacement baseline changed on main", "stale", [file.targetPath]);
      }
    } else if (existing !== undefined) {
      if (existing.mode !== DELIVERY_FILE_MODE || existing.type !== "blob") {
        throw new SafePersistDataError("Completed output target is not a plain data file", "integrity-refused", [file.targetPath]);
      }
      throw new SafePersistDataError("Immutable output collision", "integrity-refused", [file.targetPath]);
    }
    writes.push(file);
    if (existing === undefined) additions.push(file);
  }
  return { writes, additions };
}

async function isGitAncestor(repository: string, ancestor: string, tip: string, timeout: number, signal?: AbortSignal): Promise<boolean> {
  if (ancestor === tip) return true;
  const result = await runGit(repository, ["merge-base", "--is-ancestor", ancestor, tip], { timeout, signal });
  if (result.code === 0) return true;
  if (result.code === 1) return false;
  throw new SafePersistDataError("Git could not verify delivery history", "delivery-failed");
}

async function checkVerifiedAuthority(repository: string, base: string, timeout: number, signal?: AbortSignal): Promise<void> {
  const checks = [
    requiredGit(repository, ["cat-file", "--batch-check=%(objecttype)"], {
      input: new TextEncoder().encode(`${base}\n`), timeout, signal,
    }),
    requiredGitOutput(repository, ["remote", "get-url", "--all", "origin"], { timeout, signal }),
    requiredGitOutput(repository, ["remote", "get-url", "--push", "--all", "origin"], { timeout, signal }),
  ] as const;
  if (signal !== undefined) await Promise.allSettled(checks);
  const [type, fetchUrl, pushUrl] = await Promise.all(checks);
  if (type !== "commit" || !/^[^\r\n]+\r?\n$/.test(fetchUrl) || fetchUrl !== pushUrl) {
    throw new SafePersistDataError("Verified delivery requires a commit and one matching fetch and push origin", "integrity-refused");
  }
}

async function checkReplacementBaselines(
  repository: string,
  base: string,
  files: readonly FileMapping[],
  verifiedFiles: ReadonlyMap<string, VerifiedFile>,
  timeout: number,
): Promise<void> {
  const replacements = files.filter(file => verifiedFiles.get(file.targetPath)?.replacement_baseline !== undefined);
  const entries = await readGitTargets(repository, base, replacements, timeout, true);
  for (const file of replacements) {
    const baseline = verifiedFiles.get(file.targetPath)?.replacement_baseline;
    checkGitParents(entries, file.targetPath);
    if (baseline === undefined || !matchesBaseline(entries.get(file.targetPath), baseline)) {
      throw new SafePersistDataError("Replacement baseline does not match the selected commit", "integrity-refused", [file.targetPath]);
    }
  }
}

async function refuseNewIgnoredFiles(
  repository: string,
  files: readonly FileMapping[],
  timeout: number,
  signal?: AbortSignal,
  detail = "New ignored output is refused",
): Promise<void> {
  if (files.length === 0) return;
  const checked = await runGit(repository, ["check-ignore", "--no-index", "-z", "--stdin"], {
    input: new TextEncoder().encode(files.map(file => `${file.targetPath}\0`).join("")),
    timeout,
    signal,
    literalPaths: false,
  });
  if (checked.code !== 0 && checked.code !== 1) {
    throw new SafePersistDataError(
      `Git could not check named output ignore rules (exit ${checked.code}): ${checked.stderr.trim()}`,
      "delivery-failed",
    );
  }
  const ignored = new Set(new TextDecoder().decode(checked.stdout).split("\0").filter(Boolean));
  for (const file of files) {
    if (ignored.has(file.targetPath)) {
      throw new SafePersistDataError(detail, "integrity-refused", [file.targetPath]);
    }
  }
}

async function createCandidate(
  repository: string,
  base: string,
  files: readonly FileMapping[],
  blobs: ReadonlyMap<string, string>,
  message: string,
  committer: SafePersistDataCommitter,
  timeout: number,
  batchFiles?: readonly FileMapping[],
): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "safe-persist-data-"));
  const index = join(directory, "index");
  try {
    await requiredGit(repository, ["-c", "core.sparseCheckout=false", "-c", "index.sparse=false", "read-tree", base], {
      index,
      timeout,
    });
    const entries = files
      .filter(file => blobs.has(file.targetPath))
      .map(file => `${DELIVERY_FILE_MODE} ${blobs.get(file.targetPath)}\t${file.targetPath}\0`)
      .join("");
    await requiredGit(repository, ["-c", "core.sparseCheckout=false", "-c", "index.sparse=false", "update-index", "-z", "--index-info"], {
      index,
      input: new TextEncoder().encode(entries),
      timeout,
    });
    const tree = await requiredGit(repository, [
      "-c", "core.sparseCheckout=false", "-c", "index.sparse=false", "write-tree",
      ...(batchFiles === undefined ? [] : ["--missing-ok"]),
    ], {
      index,
      timeout,
    });
    if (batchFiles !== undefined) {
      const [entries, changedPaths] = await Promise.all([
        readGitTargets(repository, tree, batchFiles, timeout, true),
        requiredGitOutput(repository, ["diff-tree", "-r", "--no-renames", "--name-only", "-z", base, tree], { timeout }),
      ]);
      if (!batchFiles.every(file => matchesPlainBlob(entries.get(file.targetPath), blobs.get(file.targetPath)))) {
        throw new SafePersistDataError("Git candidate does not contain the full verified write set", "delivery-failed");
      }
      const changed = new Set(changedPaths.split("\0").filter(Boolean));
      if (changed.size !== files.length || !files.every(file => changed.has(file.targetPath))) {
        throw new SafePersistDataError("Git candidate changed paths outside the verified write set", "delivery-failed");
      }
    }
    return requiredGit(repository, [
      "commit-tree", tree, "-p", base, "-m", message,
    ], { timeout, identity: committer });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export function remainingTimeout(deadline: number): number {
  const remaining = Math.ceil(deadline - performance.now());
  if (remaining <= 0) {
    throw new SafePersistDataError("Prepared batch deadline exhausted", "delivery-failed");
  }
  return remaining;
}

async function buildPreparedBlobs(
  repository: string,
  sourceRoot: string,
  operations: readonly PreparedBatchOperation[],
  deadline: number,
  signal?: AbortSignal,
  checkCleanFilters = false,
): Promise<Map<string, string>> {
  const blobs = new Map<string, string>();
  for (const operation of operations) {
    checkCancellation(signal);
    if (operation.kind === "delete") continue;
    const file = { sourcePath: operation.source_path, targetPath: operation.path };
    let bytes: Uint8Array;
    try {
      bytes = await checkedSource(sourceRoot, file);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") {
        throw new SafePersistDataError("Prepared batch source is missing", "integrity-refused", [operation.source_path]);
      }
      throw error;
    }
    if (createHash("sha256").update(bytes).digest("hex") !== operation.sha256) {
      throw new SafePersistDataError("Prepared batch source hash does not match", "integrity-refused", [operation.source_path]);
    }
    const blob = await requiredGit(
      repository,
      ["hash-object", "--no-filters", "-w", "--stdin"],
      { input: bytes, timeout: remainingTimeout(deadline), signal },
    );
    if (checkCleanFilters) {
      const filtered = await requiredGit(
        repository, ["hash-object", `--path=${operation.path}`, "--stdin"],
        { input: bytes, timeout: remainingTimeout(deadline), signal },
      );
      if (filtered !== blob) {
        throw new SafePersistDataError("Git filter changed confirmed bytes", "integrity-refused", [operation.path]);
      }
    }
    blobs.set(operation.path, blob);
  }
  return blobs;
}

async function createPreparedCandidate(
  repository: string,
  base: string,
  operations: readonly PreparedBatchOperation[],
  blobs: ReadonlyMap<string, string>,
  message: string,
  committer: SafePersistDataCommitter,
  deadline: number,
  signal?: AbortSignal,
): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "prepared-data-batch-"));
  const index = join(directory, "index");
  const timeout = () => remainingTimeout(deadline);
  try {
    await requiredGit(repository, ["-c", "core.sparseCheckout=false", "-c", "index.sparse=false", "read-tree", base], {
      index,
      timeout: timeout(),
      signal,
    });
    const updates = operations.map(operation => operation.kind === "delete"
      ? `0 ${"0".repeat(base.length)}\t${operation.path}\0`
      : `${DELIVERY_FILE_MODE} ${blobs.get(operation.path)}\t${operation.path}\0`)
      .join("");
    if (updates.length > 0) {
      await requiredGit(repository, ["-c", "core.sparseCheckout=false", "-c", "index.sparse=false",
        "update-index", "-z", "--index-info"], {
        index,
        input: new TextEncoder().encode(updates),
        timeout: timeout(),
        signal,
      });
    }
    const tree = await requiredGit(repository, [
      "-c", "core.sparseCheckout=false", "-c", "index.sparse=false", "write-tree", "--missing-ok",
    ], { index, timeout: timeout(), signal });
    const affectedFiles = operations.map(operation => ({ sourcePath: "", targetPath: operation.path }));
    const checks = [
      readGitTargets(repository, tree, affectedFiles, timeout(), true, signal),
      requiredGitOutput(repository, ["diff-tree", "-r", "--no-renames", "--name-only", "-z", base, tree], {
        timeout: timeout(), signal,
      }),
    ] as const;
    if (signal !== undefined) await Promise.allSettled(checks);
    const [entries, changedPaths] = await Promise.all(checks);
    const expectedPaths = new Set(operations.map(operation => operation.path));
    const actualPaths = new Set(changedPaths.split("\0").filter(Boolean));
    const exactOperations = operations.every(operation => operation.kind === "delete"
      ? entries.get(operation.path) === undefined
      : matchesPlainBlob(entries.get(operation.path), blobs.get(operation.path)));
    if (!exactOperations || actualPaths.size !== expectedPaths.size
      || [...expectedPaths].some(path => !actualPaths.has(path))) {
      throw new SafePersistDataError("Prepared candidate does not match the complete operation set", "delivery-failed");
    }
    const candidate = await requiredGit(repository, ["commit-tree", tree, "-p", base, "-m", message], {
      timeout: timeout(),
      identity: committer,
      signal,
    });
    const parentLine = await requiredGit(repository, ["rev-list", "--parents", "-n", "1", candidate], {
      timeout: timeout(), signal,
    });
    if (parentLine !== `${candidate} ${base}`) {
      throw new SafePersistDataError("Prepared candidate must have the selected base as its only parent", "delivery-failed");
    }
    return candidate;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export function operationMatchesTip(
  operation: PreparedBatchOperation,
  entries: ReadonlyMap<string, TreeEntry>,
  blobs: ReadonlyMap<string, string>,
): boolean {
  const entry = entries.get(operation.path);
  return operation.kind === "delete"
    ? entry === undefined
    : matchesPlainBlob(entry, blobs.get(operation.path));
}

function preparedResult(
  status: CommitPreparedBatchResult["status"],
  base: string,
  observedTip: string,
  pushCount: number,
  paths: readonly string[],
): CommitPreparedBatchResult {
  return CommitPreparedBatchResultSchema.parse({
    status,
    base_commit: base,
    observed_tip: observedTip,
    push_count: pushCount,
    paths,
  });
}

type PreparedPush = {
  candidate: string | null;
  pushCount: number;
};

type CompletedConfirmation = {
  tip: string;
  effectsVisible: boolean;
  candidateVisible: boolean;
};

type PushDisposition = "accepted" | "rejected" | "uncertain";

export type PreparedMainPush = PreparedPush & {
  disposition?: PushDisposition;
  observedTip?: string;
  confirmation?: CompletedConfirmation;
};

function completedPushDisposition(pushed: GitResult, candidate: string): PushDisposition {
  if (pushed.code === 0) return "accepted";
  for (const line of new TextDecoder().decode(pushed.stdout).split(/\r?\n/)) {
    const [flag, ref, detail] = line.split("\t");
    if (ref !== `${candidate}:${MAIN_REF}`) continue;
    // Porcelain's space flag is an acknowledged fast-forward, even if the transport later fails.
    if (flag === " ") return "accepted";
    if (flag === "!" && (detail?.startsWith("[rejected]") || detail?.startsWith("[remote rejected]"))) {
      return "rejected";
    }
  }
  return "uncertain";
}

async function pushPreparedCandidate(
  input: Pick<CommitPreparedBatchInput, "batch" | "message" | "committer">,
  repository: string,
  operations: readonly PreparedBatchOperation[],
  blobs: ReadonlyMap<string, string>,
  deadline: number,
  attempt: PreparedPush,
  options: { signal?: AbortSignal | undefined; beforePush?: () => void; porcelain?: boolean } = {},
): Promise<{ candidate: string; pushed: GitResult }> {
  const { signal } = options;
  const base = input.batch.base_commit;
  const candidate = await createPreparedCandidate(
    repository, base, operations, blobs, input.message, input.committer, deadline, signal,
  );
  attempt.candidate = candidate;
  checkCancellation(signal);
  options.beforePush?.();
  const pushed = await runGit(repository, [
    "push",
    ...(options.porcelain ? ["--porcelain"] : []),
    "--no-thin",
    `--force-with-lease=${MAIN_REF}:${base}`,
    "--no-follow-tags",
    "--recurse-submodules=no",
    "origin",
    `${candidate}:${MAIN_REF}`,
  ], {
    timeout: remainingTimeout(deadline),
    onSpawn: () => { attempt.pushCount++; },
    signal,
    porcelain: options.porcelain,
  });
  return { candidate, pushed };
}

async function readPreparedConfirmation(
  repository: string,
  tip: string,
  candidate: string,
  operations: readonly PreparedBatchOperation[],
  blobs: ReadonlyMap<string, string>,
  deadline: number,
  signal?: AbortSignal,
  requireSafeParents = false,
): Promise<CompletedConfirmation> {
  const requiredFiles = operations.map(operation => ({ sourcePath: "", targetPath: operation.path }));
  const entries = await readGitTargets(repository, tip, requiredFiles, remainingTimeout(deadline), true, signal);
  return {
    tip,
    effectsVisible: operations.every(operation => operationMatchesTip(operation, entries, blobs)
      && (!requireSafeParents || hasSafeGitParents(entries, operation.path))),
    candidateVisible: await isGitAncestor(repository, candidate, tip, remainingTimeout(deadline), signal),
  };
}

type PreparedRoots = Pick<CommitPreparedBatchInput, "repository" | "sourceRoot">;

async function openPreparedWorktree(
  roots: PreparedRoots, timeout: number, signal?: AbortSignal,
): Promise<PreparedRoots> {
  absoluteRoot(roots.sourceRoot, "sourceRoot");
  absoluteRoot(roots.repository, "repository");
  const sourceRoot = await realpath(roots.sourceRoot);
  const repository = await realpath(roots.repository);
  const worktree = await requiredGit(repository, ["rev-parse", "--show-toplevel"], { timeout, signal });
  if (await realpath(worktree) !== repository) {
    throw new SafePersistDataError("Git destination must name the worktree root", "integrity-refused");
  }
  return { sourceRoot, repository };
}

type InspectedPreparedBatch = {
  repository: string;
  base: string;
  entries: ReadonlyMap<string, TreeEntry>;
  blobs: ReadonlyMap<string, string>;
};

export async function inspectCompletedMain(
  roots: PreparedRoots,
  source: string,
  operations: readonly PreparedBatchOperation[],
  addBaselines: ReadonlyMap<string, ReplacementBaseline>,
  deadline: number,
): Promise<InspectedPreparedBatch> {
  const timeout = () => remainingTimeout(deadline);
  const { repository, sourceRoot } = await openPreparedWorktree(roots, timeout());
  await checkVerifiedAuthority(repository, source, timeout());
  const files = operations.map(operation => ({ sourcePath: operation.path, targetPath: operation.path }));
  const original = await readGitTargets(repository, source, files, timeout(), true);
  for (const operation of operations) {
    checkGitParents(original, operation.path);
    const baseline = operation.kind === "add" ? addBaselines.get(operation.path) : operation.baseline;
    if (baseline === undefined || !matchesBaseline(original.get(operation.path), baseline)) {
      throw new SafePersistDataError("Operation baseline does not match its source commit", "integrity-refused", [operation.path]);
    }
    if (operation.kind === "delete") {
      try {
        await checkedSourcePath(sourceRoot, operation.path);
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") continue;
        throw error;
      }
      throw new SafePersistDataError("Completed deletion still exists", "integrity-refused", [operation.path]);
    }
  }
  await refuseNewIgnoredFiles(
    repository, files.filter(file => !original.has(file.targetPath)), timeout(),
    undefined, "ignored write was written and did not stage",
  );
  const blobs = await buildPreparedBlobs(repository, sourceRoot, operations, deadline, undefined, true);
  const base = await fetchMain(repository, timeout());
  const entries = base === source ? original : await readGitTargets(repository, base, files, timeout(), true);
  for (const operation of operations) checkGitParents(entries, operation.path);
  return { repository, base, entries, blobs };
}

export async function observeCompletedPush(
  inspected: InspectedPreparedBatch, candidate: string, operations: readonly PreparedBatchOperation[], deadline: number,
): Promise<CompletedConfirmation> {
  const tip = await fetchMain(inspected.repository, remainingTimeout(deadline));
  return readPreparedConfirmation(inspected.repository, tip, candidate, operations, inspected.blobs, deadline, undefined, true);
}

type CompletedPreparation = {
  inspected: InspectedPreparedBatch;
  required: readonly PreparedBatchOperation[];
  attempt: PreparedMainPush;
  deadline: number;
  retry: PushRetry;
};

export function commitInspectedPreparedBatch(
  rawInput: CommitPreparedBatchInput, inspected: InspectedPreparedBatch,
  required: readonly PreparedBatchOperation[], attempt: PreparedMainPush, deadline: number, retry: PushRetry,
): Promise<CommitPreparedBatchResult> {
  return executePreparedBatch(rawInput, {}, { inspected, required, attempt, deadline, retry });
}

export function commitPreparedBatch(
  rawInput: CommitPreparedBatchInput,
  options: { signal?: AbortSignal; confirmationPaths?: readonly string[] } = {},
): Promise<CommitPreparedBatchResult> {
  return executePreparedBatch(rawInput, options);
}

async function executePreparedBatch(
  rawInput: CommitPreparedBatchInput,
  options: { signal?: AbortSignal; confirmationPaths?: readonly string[] },
  completed?: CompletedPreparation,
): Promise<CommitPreparedBatchResult> {
  const input = CommitPreparedBatchInputSchema.parse(rawInput);
  const requiredPaths = new Set(options.confirmationPaths ?? input.batch.operations.map(operation => operation.path));
  const required = completed?.required ?? input.batch.operations.filter(operation => requiredPaths.has(operation.path));
  if (options.confirmationPaths !== undefined && (requiredPaths.size !== options.confirmationPaths.length
    || required.length !== requiredPaths.size || required.length === 0 && input.batch.operations.length > 0)) {
    throw new SafePersistDataError("Confirmation must name distinct required batch targets", "integrity-refused");
  }
  let observedTip: string | null = null;
  const attempt = completed?.attempt ?? { candidate: null, pushCount: 0 };
  const deadline = completed?.deadline ?? performance.now() + input.remainingDeadlineSeconds * 1000;
  const timeout = () => remainingTimeout(deadline);
  try {
    checkCancellation(options.signal);
    const inspected = completed?.inspected;
    const { repository, sourceRoot } = inspected === undefined
      ? await openPreparedWorktree(input, timeout(), options.signal)
      : { repository: inspected.repository, sourceRoot: input.sourceRoot };
    if (inspected === undefined) {
      await checkVerifiedAuthority(repository, input.batch.base_commit, timeout(), options.signal);
    }
    observedTip = inspected?.base ?? await fetchMain(repository, timeout(), options.signal);
    if (observedTip !== input.batch.base_commit) {
      throw new PreparedBatchDeliveryError(
        "Main moved from the prepared batch base",
        "base_moved",
        observedTip,
        attempt.pushCount,
        input.batch.operations.map(operation => operation.path),
      );
    }

    const affectedFiles = input.batch.operations
      .map(operation => ({ sourcePath: "", targetPath: operation.path }));
    const baseEntries = inspected?.entries
      ?? await readGitTargets(repository, input.batch.base_commit, affectedFiles, timeout(), true, options.signal);
    for (const operation of input.batch.operations) {
      checkGitParents(baseEntries, operation.path);
      const current = baseEntries.get(operation.path);
      if (operation.kind === "add") {
        if (current !== undefined) {
          throw new SafePersistDataError("Prepared add target already exists on its base", "integrity-refused", [operation.path]);
        }
      } else {
        if (!matchesBaseline(current, operation.baseline)) {
          throw new SafePersistDataError("Prepared operation baseline does not match its base", "integrity-refused", [operation.path]);
        }
      }
    }

    const blobs = inspected?.blobs
      ?? await buildPreparedBlobs(repository, sourceRoot, input.batch.operations, deadline, options.signal);
    const changedOperations = input.batch.operations.filter(operation => operation.kind === "delete"
      || !matchesPlainBlob(baseEntries.get(operation.path), blobs.get(operation.path)));
    if (changedOperations.length === 0) {
      checkCancellation(options.signal);
      return preparedResult(
        input.batch.operations.length === 0 ? "no-changes" : "already-on-main",
        input.batch.base_commit,
        observedTip,
        attempt.pushCount,
        input.batch.operations.map(operation => operation.path),
      );
    }

    if (inspected === undefined) {
      await refuseNewIgnoredFiles(repository, changedOperations
        .filter((operation): operation is Exclude<PreparedBatchOperation, { kind: "delete" }> =>
          operation.kind !== "delete" && baseEntries.get(operation.path) === undefined)
        .map(operation => ({ sourcePath: operation.source_path, targetPath: operation.path })), timeout(), options.signal);
    }
    const { candidate, pushed } = await pushPreparedCandidate(
      input, repository, changedOperations, blobs, deadline, attempt, {
        signal: options.signal,
        beforePush: () => { observedTip = null; },
        porcelain: completed !== undefined,
      },
    );
    if (completed !== undefined) completed.attempt.disposition = completedPushDisposition(pushed, candidate);
    const confirmationDeadline = completed === undefined
      ? deadline : calculateConfirmationDeadline(completed.retry, deadline);
    observedTip = await fetchMain(repository, remainingTimeout(confirmationDeadline), options.signal);
    if (completed !== undefined) completed.attempt.observedTip = observedTip;
    const confirmation = await readPreparedConfirmation(
      repository, observedTip, candidate, required, blobs, confirmationDeadline, options.signal, completed !== undefined,
    );
    if (completed !== undefined) completed.attempt.confirmation = confirmation;
    const { effectsVisible, candidateVisible } = confirmation;
    if (effectsVisible && candidateVisible) {
      return preparedResult(
        "landed",
        input.batch.base_commit,
        observedTip,
        attempt.pushCount,
        required.map(operation => operation.path),
      );
    }
    if (candidateVisible || pushed.code === 0) {
      throw new PreparedBatchDeliveryError(
        "Prepared candidate landed but required operations are not visible",
        "lost",
        observedTip,
        attempt.pushCount,
        required.map(operation => operation.path),
      );
    }
    if (observedTip !== input.batch.base_commit) {
      throw new PreparedBatchDeliveryError(
        "Main moved before the prepared candidate landed",
        "base_moved",
        observedTip,
        attempt.pushCount,
        input.batch.operations.map(operation => operation.path),
      );
    }
    throw new PreparedBatchDeliveryError(
      "Git refused the prepared candidate",
      "delivery-failed",
      observedTip,
      attempt.pushCount,
      changedOperations.map(operation => operation.path),
    );
  } catch (error) {
    if (error instanceof PreparedBatchDeliveryError) throw error;
    if (attempt.pushCount > 0) {
      throw new PreparedBatchDeliveryError(
        "Git push outcome could not be confirmed",
        "unconfirmed",
        observedTip,
        attempt.pushCount,
        required.map(operation => operation.path),
        attempt.candidate,
      );
    }
    if (error instanceof PreparedBatchCancelled) {
      throw new PreparedBatchDeliveryError(
        "Prepared batch cancelled before push",
        "cancelled",
        observedTip,
        attempt.pushCount,
        input.batch.operations.map(operation => operation.path),
      );
    }
    if (options.signal?.aborted) {
      throw new PreparedBatchDeliveryError(
        "Git cancellation failed before push",
        "delivery-failed",
        observedTip,
        attempt.pushCount,
        input.batch.operations.map(operation => operation.path),
      );
    }
    if (error instanceof SafePersistDataError) {
      throw new PreparedBatchDeliveryError(
        error.message,
        error.code === "integrity-refused" ? "integrity-refused" : "delivery-failed",
        observedTip,
        attempt.pushCount,
        error.paths,
      );
    }
    throw error;
  }
}

async function deliverToGit(
  input: Extract<SafePersistDataInput, { destination: { kind: "git" } }>,
  progress: { pushes: number },
): Promise<SafePersistDataResult> {
  if (input.files.length === 0) {
    return { destination: "git", status: "no-changes", commit: null, files: 0, paths: [] };
  }
  absoluteRoot(input.sourceRoot, "sourceRoot");
  absoluteRoot(input.destination.repository, "repository");
  const sourceRoot = await realpath(input.sourceRoot);
  const repository = await realpath(input.destination.repository);
  const worktree = await requiredGit(repository, ["rev-parse", "--show-toplevel"]);
  if (await realpath(worktree) !== repository) {
    throw new SafePersistDataError("Git destination must name the worktree root", "integrity-refused");
  }

  const { files, verifiedBatch } = input;
  const verifiedFiles = new Map(verifiedBatch?.files.map(file => [file.target_path, file]));
  const deadlineSeconds = input.retry.deadline_seconds.default;
  if (deadlineSeconds === undefined) {
    throw new SafePersistDataError("Push retry requires deadline_seconds.default", "integrity-refused");
  }
  const deadline = performance.now() + deadlineSeconds * 1000;
  let candidate: string | undefined;
  const verified = verifiedBatch !== undefined;
  let verifiedBaseChecked = false;
  const confirmed = (commit: string): SafePersistDataResult => ({
    destination: "git",
    status: candidate === undefined ? "already-on-main" : "landed",
    commit,
    files: files.length,
    paths: files.map(file => file.targetPath),
  });
  while (performance.now() < deadline) {
    const timeout = Math.max(1, Math.ceil(deadline - performance.now()));
    const base = await fetchMain(repository, timeout);
    if (verifiedBatch !== undefined) {
      if (!verifiedBaseChecked) {
        await checkVerifiedAuthority(repository, verifiedBatch.base_commit, timeout);
        await checkReplacementBaselines(repository, verifiedBatch.base_commit, files, verifiedFiles, timeout);
        verifiedBaseChecked = true;
      }
      if (!await isGitAncestor(repository, verifiedBatch.base_commit, base, timeout)) {
        throw new SafePersistDataError("Main no longer descends from the selected commit", "stale");
      }
    }
    const blobs = await buildGitBlobs(repository, files, sourceRoot, timeout, verifiedFiles);
    const entries = await readGitTargets(repository, base, files, timeout, verified);
    const { writes, additions } = planGitWrites(entries, files, blobs, verifiedFiles);
    if (writes.length === 0) return confirmed(base);

    await refuseNewIgnoredFiles(repository, additions, timeout);
    candidate = await createCandidate(
      repository, base, writes, blobs, input.message, input.committer, timeout,
      verifiedBatch === undefined ? undefined : files,
    );
    // The lease compares the exact inspected tip. Its candidate has that tip as its parent, so it cannot rewrite history.
    const pushOptions = verifiedBatch === undefined ? [] : [
      `--force-with-lease=${MAIN_REF}:${base}`, "--no-follow-tags", "--recurse-submodules=no",
    ];
    const pushed = await runGit(repository, ["push", "--no-thin", ...pushOptions, "origin", `${candidate}:${MAIN_REF}`], {
      timeout, onSpawn: () => { progress.pushes++; },
    });
    const confirmDeadline = calculateConfirmationDeadline(input.retry, deadline);
    const observed = await fetchMain(repository, remainingTimeout(confirmDeadline));
    const actual = await readGitTargets(repository, observed, files, remainingTimeout(confirmDeadline), verified);
    if (verifiedBatch !== undefined) {
      const exact = files.every(file => matchesPlainBlob(actual.get(file.targetPath), blobs.get(file.targetPath)));
      const sameHistory = await isGitAncestor(
        repository, verifiedBatch.base_commit, observed, remainingTimeout(confirmDeadline),
      );
      if (exact && sameHistory) return confirmed(observed);
      if (pushed.code === 0
        || await isGitAncestor(repository, candidate, observed, remainingTimeout(confirmDeadline))) {
        throw new SafePersistDataError("Git candidate landed but the verified batch is not visible on main", "lost");
      }
      if (!sameHistory) {
        throw new SafePersistDataError("Main no longer descends from the selected commit", "stale");
      }
      planGitWrites(actual, files, blobs, verifiedFiles);
    } else {
      if (planGitWrites(actual, files, blobs, verifiedFiles).writes.length === 0) return confirmed(observed);
      if (pushed.code === 0) {
        throw new SafePersistDataError("Git accepted the candidate but completed files are not visible", "delivery-failed");
      }
    }
    const remaining = deadline - performance.now();
    if (remaining <= 0) break;
    const backoff = Math.ceil(calculatePushBackoffMs(input.retry, progress.pushes));
    if (backoff >= remaining) break;
    await new Promise(resolveDelay => setTimeout(resolveDelay, backoff));
  }
  throw new SafePersistDataError(
    "Git delivery retry deadline exhausted; completed files are retained",
    verified && progress.pushes > 0 ? "push-refused" : "delivery-failed",
  );
}

async function ensureArtifactParents(root: string, path: string): Promise<string> {
  let current = root;
  const parts = path.split("/");
  for (const part of parts.slice(0, -1)) {
    current = join(current, part);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink() || !info.isDirectory()) {
        throw new SafePersistDataError("Artifact target contains a symlink or non-directory parent", "integrity-refused", [path]);
      }
    } catch (error) {
      if (error instanceof SafePersistDataError || (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      await mkdir(current);
    }
  }
  return join(current, parts.at(-1)!);
}

async function artifactTargetStatus(root: string, file: CheckedFile): Promise<"missing" | "present"> {
  let parent = root;
  const parts = file.targetPath.split("/");
  for (const part of parts.slice(0, -1)) {
    parent = join(parent, part);
    try {
      const info = await lstat(parent);
      if (info.isSymbolicLink() || !info.isDirectory()) {
        throw new SafePersistDataError("Artifact target contains a symlink or non-directory parent", "integrity-refused", [file.targetPath]);
      }
    } catch (error) {
      if (error instanceof SafePersistDataError || (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return "missing";
    }
  }
  const target = join(parent, parts.at(-1)!);
  try {
    const info = await lstat(target);
    if (info.isSymbolicLink() || !info.isFile() || (process.platform !== "win32" && (info.mode & 0o111) !== 0)) {
      throw new SafePersistDataError("Artifact target is not a plain data file", "integrity-refused", [file.targetPath]);
    }
    const existing = await readFile(target);
    if (!existing.equals(file.bytes)) {
      throw new SafePersistDataError("Immutable artifact collision", "integrity-refused", [file.targetPath]);
    }
    return "present";
  } catch (error) {
    if (error instanceof SafePersistDataError || (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return "missing";
  }
}

async function writeArtifact(root: string, file: CheckedFile): Promise<boolean> {
  const target = await ensureArtifactParents(root, file.targetPath);
  const parent = join(target, "..");
  const temporary = join(parent, `.safe-persist-${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, file.bytes, { flag: "wx", mode: 0o600 });
    if (process.platform !== "win32") await chmod(temporary, 0o644);
    try {
      await link(temporary, target);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const status = await artifactTargetStatus(root, file);
      if (status === "present") return false;
      throw new SafePersistDataError("Artifact target changed during delivery", "integrity-refused", [file.targetPath]);
    }
  } finally {
    await unlink(temporary).catch(error => {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    });
  }
}

async function deliverToArtifactDirectory(
  input: Extract<SafePersistDataInput, { destination: { kind: "artifact-directory" } }>,
): Promise<SafePersistDataResult> {
  if (input.files.length === 0) {
    return { destination: "artifact-directory", status: "no-changes", files: 0, paths: [] };
  }
  absoluteRoot(input.sourceRoot, "sourceRoot");
  absoluteRoot(input.destination.directory, "artifact directory");
  await mkdir(input.destination.directory, { recursive: true });
  const sourceRoot = await realpath(input.sourceRoot);
  const root = await realpath(input.destination.directory);
  const files: CheckedFile[] = input.files.map(file => ({ ...file, bytes: new Uint8Array() }));
  for (const file of files) file.bytes = await checkedSource(sourceRoot, file);
  const statuses = await Promise.all(files.map(file => artifactTargetStatus(root, file)));
  if (statuses.every(status => status === "present")) {
    return {
      destination: "artifact-directory",
      status: "already-present",
      files: files.length,
      paths: files.map(file => file.targetPath),
    };
  }
  let wrote = false;
  for (const [index, file] of files.entries()) {
    if (statuses[index] === "present") continue;
    wrote = (await writeArtifact(root, file)) || wrote;
  }
  return {
    destination: "artifact-directory",
    status: wrote ? "written" : "already-present",
    files: files.length,
    paths: files.map(file => file.targetPath),
  };
}

export async function safe_persist_data(
  input: SafePersistDataInput, observeVerifiedPushes?: (count: number) => void,
): Promise<SafePersistDataResult> {
  const parsed = SafePersistDataInputSchema.parse(input);
  if (!("retry" in parsed)) return SafePersistDataResultSchema.parse(await deliverToArtifactDirectory(parsed));
  const progress = { pushes: 0 };
  try {
    return SafePersistDataResultSchema.parse(await deliverToGit(parsed, progress));
  } finally {
    if (parsed.verifiedBatch !== undefined) observeVerifiedPushes?.(progress.pushes);
  }
}
