/** Materialize one confirmed publication tip's inventory and caller-resolved state inputs. */
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { lstat, mkdir, readFile, realpath, unlink } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { WriterIdentitySchema } from "../../../packages/common-contracts/src/schemas/envelope.schema";
import {
  PublicationInventoryDefaults,
  PublicationInventorySchema,
} from "../../../packages/common-contracts/src/schemas/publication-inventory.schema";
import {
  NativeRelativePathSchema,
} from "../../../packages/common-contracts/src/schemas/publication-input.schema";
import {
  CommitShaSchema,
  RelPathSchema,
  SchemaVersionSchema,
  Sha256Schema,
} from "../../../packages/common-contracts/src/schemas/primitives";
import { writeAtomically } from "../../../packages/ledger-file-writer/src/atomic-file";
import { z } from "zod";

const INVENTORY_PATH = "frontend/public/publication.json";
const IMPORTED_STATE_REF = "refs/worktree/publication-input-state";
const RECEIPT_ROOT = "backend/var/publication";
const PUBLICATION_RECEIPT_VERSION = "2026-10-09";
const MAX_GIT_PATH_ARGUMENT_BYTES = 16_000;
const PublicationReceiptJobSchema = z.enum(["work", "assemble", "backfill"]);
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

const PublicationReceiptSchema = z.strictObject({
  version: SchemaVersionSchema.default(PUBLICATION_RECEIPT_VERSION),
  identity: WriterIdentitySchema,
  writes: z.record(RelPathSchema, Sha256Schema).default({}),
});

export type PublishedInputReceiptJob = "work" | "assemble" | "backfill";

export type PublishedInputReceiptContext = {
  job: PublishedInputReceiptJob;
  identity: z.input<typeof WriterIdentitySchema>;
};

export type MaterializePublishedInputsInput = {
  /** Absolute root of the owned job checkout. */
  repositoryRoot: string;
  /** Full commit SHA observed by the caller, not a branch name or artifact claim. */
  observedTip: string;
  /** Exact bounded state file or partition paths resolved from committed settings. */
  stateInputs: readonly string[];
  /** Optional receipt identity used only to preserve this invocation's completed writes. */
  receipt?: PublishedInputReceiptContext;
};

export type MaterializePublishedInputsResult = {
  observedTip: string;
  publicInputs: readonly string[];
  stateInputs: readonly string[];
  materialized: readonly string[];
  removedStateInputs: readonly string[];
};

type GitEntry = { mode: string; type: string; oid: string; path: string };
type GitRunResult = { code: number; stdout: Buffer };
type ParsedInventory = ReturnType<typeof PublicationInventorySchema.parse>;
type Inventory = Omit<ParsedInventory, "changelog" | "entries"> & {
  changelog: NonNullable<ParsedInventory["changelog"]>;
  entries: NonNullable<ParsedInventory["entries"]>;
};

function gitEnvironment(): NodeJS.ProcessEnv {
  const environment = { ...process.env };
  for (const key of GIT_ENVIRONMENT_KEYS) delete environment[key];
  environment.GIT_LITERAL_PATHSPECS = "1";
  environment.GIT_NO_LAZY_FETCH = "1";
  environment.GIT_NO_REPLACE_OBJECTS = "1";
  environment.GIT_TERMINAL_PROMPT = "0";
  environment.GIT_OPTIONAL_LOCKS = "0";
  return environment;
}

function runGit(
  repositoryRoot: string,
  args: readonly string[],
  input?: Buffer,
): Promise<GitRunResult> {
  return new Promise((resolveResult, rejectResult) => {
    const child = spawn("git", [...args], {
      cwd: repositoryRoot,
      env: gitEnvironment(),
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const stdout: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.resume();
    child.stdin.end(input);
    child.once("error", () => rejectResult(new Error(`Could not start Git ${args[0] ?? "operation"}`)));
    child.once("close", code => {
      if (code === null) {
        rejectResult(new Error(`Git ${args[0] ?? "operation"} was interrupted`));
        return;
      }
      resolveResult({ code, stdout: Buffer.concat(stdout) });
    });
  });
}

async function requiredGit(repositoryRoot: string, args: readonly string[]): Promise<Buffer> {
  const result = await runGit(repositoryRoot, args);
  if (result.code !== 0) throw new Error(`Git ${args[0] ?? "operation"} failed`);
  return result.stdout;
}

function parseTreeEntries(output: Buffer): GitEntry[] {
  const entries: GitEntry[] = [];
  for (const record of output.toString("utf8").split("\0")) {
    if (record === "") continue;
    const separator = record.indexOf("\t");
    if (separator < 0) throw new Error("Git returned an invalid named tree entry");
    const metadata = record.slice(0, separator).split(" ");
    const path = record.slice(separator + 1);
    if (metadata.length !== 3 || path === "") throw new Error("Git returned an invalid named tree entry");
    const [mode, type, oid] = metadata;
    if (!mode || !type || !oid) throw new Error("Git returned an invalid named tree entry");
    entries.push({ mode, type, oid, path });
  }
  return entries;
}

function namedPath(path: string): string {
  const parsed = NativeRelativePathSchema.parse(path);
  RelPathSchema.parse(parsed);
  if (parsed.split("/").some(part => part.toLowerCase() === ".git")) {
    throw new Error("Named publication input cannot address Git metadata");
  }
  return parsed;
}

function namedStateInputs(rawInputs: readonly string[]): string[] {
  if (!Array.isArray(rawInputs)) throw new Error("State inputs must be a named list");
  const paths = [...new Set(rawInputs.map(namedPath))].sort();
  for (const path of paths) {
    if (!path.startsWith("state/")) {
      throw new Error(`State input must stay under state/: ${path}`);
    }
    const parts = path.split("/");
    const isFile = /\.[A-Za-z0-9_-]+$/.test(parts.at(-1)!);
    if (path === "state/raw" || path === "state/compact"
      || path.startsWith("state/compact/") && !isFile
      || path.startsWith("state/raw/") && !isFile && parts.length < 6
      || !isFile && parts.length < 4) {
      throw new Error(`State input is too broad: ${path}`);
    }
  }
  return paths;
}

class NamedTreeReader {
  constructor(private readonly repositoryRoot: string) {}

  async entry(tree: string, path: string): Promise<GitEntry | null> {
    const matches = parseTreeEntries(await requiredGit(
      this.repositoryRoot,
      ["ls-tree", "-z", tree, "--", path],
    )).filter(entry => entry.path === path);
    if (matches.length > 1) throw new Error(`Git returned duplicate tree entries for ${path}`);
    return matches[0] ?? null;
  }

  async entries(
    tree: string,
    inputs: readonly string[],
    validateParents = false,
  ): Promise<Map<string, GitEntry>> {
    const entries = new Map<string, GitEntry>();
    if (inputs.length === 0) return entries;
    if (validateParents) {
      const parents = new Set<string>();
      for (const path of inputs) {
        const parts = path.split("/");
        for (let depth = 1; depth < parts.length; depth++) {
          parents.add(parts.slice(0, depth).join("/"));
        }
      }
      if (parents.size > 0) {
        const refs = [...parents].map(path => `${tree}:${path}`);
        const checked = await runGit(
          this.repositoryRoot,
          ["cat-file", "--batch-check=%(objectname) %(objecttype)"],
          Buffer.from(`${refs.join("\n")}\n`),
        );
        if (checked.code !== 0) throw new Error("Git could not validate named input parents");
        const records = checked.stdout.toString("utf8").trimEnd().split("\n");
        if (records.length !== refs.length) throw new Error("Git returned an incomplete parent listing");
        for (const record of records) {
          const fields = record.split(" ");
          if (fields.at(-1) !== "missing" && fields[1] !== "tree") {
            throw new Error("Named publication input has a non-directory source parent");
          }
        }
      }
    }
    const ordered = [...new Set(inputs)].sort();
    const scopes: string[] = [];
    for (const path of ordered) {
      const prior = scopes.at(-1);
      if (prior === undefined || !path.startsWith(`${prior}/`)) scopes.push(path);
    }
    for (const batch of pathBatches(scopes)) {
      const output = await requiredGit(
        this.repositoryRoot,
        ["ls-tree", "-r", "-t", "-z", tree, "--", ...batch],
      );
      for (const entry of parseTreeEntries(output)) {
        if (entry.mode !== "040000" || entry.type !== "tree") entries.set(entry.path, entry);
      }
    }
    return entries;
  }
}

function pathBatches(paths: readonly string[]): string[][] {
  const batches: string[][] = [];
  let batch: string[] = [];
  let size = 0;
  for (const path of paths) {
    if (size + path.length > MAX_GIT_PATH_ARGUMENT_BYTES && batch.length > 0) {
      batches.push(batch);
      batch = [];
      size = 0;
    }
    batch.push(path);
    size += path.length + 1;
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
}

async function gitBlob(repositoryRoot: string, oid: string): Promise<Buffer> {
  return requiredGit(repositoryRoot, ["cat-file", "blob", oid]);
}

async function gitBlobs(repositoryRoot: string, objectIds: readonly string[]): Promise<Map<string, Buffer>> {
  const ids = [...new Set(objectIds)];
  if (ids.length === 0) return new Map();
  for (const oid of ids) {
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(oid)) {
      throw new Error("Git returned an invalid object identity");
    }
  }
  const result = await runGit(repositoryRoot, ["cat-file", "--batch"], Buffer.from(`${ids.join("\n")}\n`));
  if (result.code !== 0) throw new Error("Git cat-file failed");
  const output = result.stdout;
  const blobs = new Map<string, Buffer>();
  let offset = 0;
  for (const requested of ids) {
    const headerEnd = output.indexOf(0x0a, offset);
    if (headerEnd < 0) throw new Error("Git returned an incomplete blob batch");
    const header = output.subarray(offset, headerEnd).toString("utf8").split(" ");
    const [oid, type, sizeText] = header;
    const size = Number(sizeText);
    if (oid !== requested || type !== "blob" || !Number.isSafeInteger(size) || size < 0) {
      throw new Error("Git returned an invalid blob batch entry");
    }
    const contentStart = headerEnd + 1;
    const contentEnd = contentStart + size;
    if (contentEnd >= output.length || output[contentEnd] !== 0x0a) {
      throw new Error("Git returned a truncated blob batch");
    }
    blobs.set(requested, output.subarray(contentStart, contentEnd));
    offset = contentEnd + 1;
  }
  if (offset !== output.length) throw new Error("Git returned trailing blob batch data");
  return blobs;
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  if (Number(value.slice(0, 4)) < 1) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function validateInventory(value: unknown): Inventory {
  const parsed = PublicationInventorySchema.parse(value);
  const inventory = {
    ...PublicationInventoryDefaults,
    ...parsed,
    changelog: parsed.changelog ?? PublicationInventoryDefaults.changelog,
    entries: parsed.entries ?? [],
  };
  if (inventory.changelog.length === 0 || inventory.changelog[0]?.version !== inventory.version) {
    throw new Error("Publication inventory version does not match its changelog");
  }
  if (inventory.dates.some(date => !validDate(date))) {
    throw new Error("Publication inventory contains an invalid UTC date");
  }
  if (inventory.dates.some((date, index) => index > 0 && inventory.dates[index - 1]! <= date)) {
    throw new Error("Publication inventory dates must be unique and newest first");
  }
  const entries = inventory.entries;
  const compareText = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;
  const ordered = [...entries].sort((left, right) =>
    compareText(left.root, right.root) || compareText(left.path, right.path),
  );
  if (entries.some((entry, index) =>
    entry.root !== ordered[index]?.root || entry.path !== ordered[index]?.path,
  )) {
    throw new Error("Publication inventory entries must be unique and sorted");
  }
  const publicEntries = entries.filter(entry => entry.root === "public");
  if (inventory.total_bytes !== publicEntries.reduce((sum, entry) => sum + entry.bytes, 0)
    || inventory.total_items !== publicEntries.reduce((sum, entry) => sum + entry.items, 0)) {
    throw new Error("Publication inventory totals do not match its public entries");
  }
  const publicPaths = new Set(publicEntries.map(entry => entry.path));
  if (publicPaths.has("publication.json")) {
    throw new Error("Publication inventory cannot name itself");
  }
  for (const entry of entries) {
    const digest = /^digest\/(\d{4})\/(\d{2})\/(\d{2})\/digest\.json$/.exec(entry.path);
    if (entry.items > 0 && (entry.root !== "public" || digest === null)) {
      throw new Error("Only public digest files can carry item counts");
    }
    if (digest !== null && !validDate(`${digest[1]}-${digest[2]}-${digest[3]}`)) {
      throw new Error("Publication inventory has an invalid digest date");
    }
  }
  for (const date of inventory.dates) {
    if (!publicPaths.has(`digest/${date.replaceAll("-", "/")}/digest.json`)) {
      throw new Error(`Publication inventory does not name digest.json for ${date}`);
    }
  }
  return inventory;
}

function receiptPaths(job: PublishedInputReceiptJob): string[] {
  if (job === "work") {
    return [
      `${RECEIPT_ROOT}/work/work-0.json`,
      `${RECEIPT_ROOT}/work/record-0.json`,
    ];
  }
  if (job === "assemble") return [`${RECEIPT_ROOT}/assemble/assemble-0.json`];
  return [`${RECEIPT_ROOT}/operator/backfill-0.json`];
}

function sameIdentity(
  left: z.infer<typeof WriterIdentitySchema>,
  right: z.infer<typeof WriterIdentitySchema>,
): boolean {
  return left.run_id === right.run_id
    && left.attempt === right.attempt
    && left.job === right.job
    && left.pipeline_name === right.pipeline_name
    && left.task_name === right.task_name
    && left.shard === right.shard
    && left.producer === right.producer
    && left.git_sha === right.git_sha;
}

async function readKnownWrites(
  repositoryRoot: string,
  receipt: PublishedInputReceiptContext | undefined,
): Promise<Map<string, string>> {
  const writes = new Map<string, string>();
  if (receipt === undefined) return writes;
  const job = PublicationReceiptJobSchema.parse(receipt.job);
  const identity = WriterIdentitySchema.parse(receipt.identity);
  const expectedJob = job === "backfill" ? "operator" : job;
  if (identity.job !== expectedJob || identity.shard !== 0) {
    throw new Error("Receipt job does not match the identified writer");
  }
  for (const path of receiptPaths(job)) {
    await assertSafeFile(repositoryRoot, path);
    let bytes: Buffer;
    try {
      bytes = await readFile(join(repositoryRoot, ...path.split("/")));
    } catch (error) {
      if (isMissing(error)) continue;
      throw error;
    }
    const parsed = PublicationReceiptSchema.parse(JSON.parse(bytes.toString("utf8")));
    if (!sameIdentity(parsed.identity, identity)) {
      throw new Error(`Publication receipt belongs to another invocation: ${path}`);
    }
    for (const [writtenPath, digest] of Object.entries(parsed.writes)) writes.set(writtenPath, digest);
  }
  return writes;
}

function isMissing(error: unknown): boolean {
  return error !== null && typeof error === "object" && "code" in error && error.code === "ENOENT";
}

async function assertSafeFile(repositoryRoot: string, path: string): Promise<boolean> {
  namedPath(path);
  const parts = path.split("/");
  let current = repositoryRoot;
  for (let index = 0; index < parts.length; index++) {
    current = join(current, parts[index]!);
    let details;
    try {
      details = await lstat(current);
    } catch (error) {
      if (isMissing(error)) return false;
      throw error;
    }
    if (details.isSymbolicLink()) throw new Error(`Symlink in published input path: ${path}`);
    if (index < parts.length - 1 && !details.isDirectory()) {
      throw new Error(`Non-directory parent in published input path: ${path}`);
    }
    if (index === parts.length - 1) {
      if (!details.isFile()) throw new Error(`Published input is not a regular file: ${path}`);
      if (process.platform !== "win32" && (details.mode & 0o111) !== 0) {
        throw new Error(`Published input is executable: ${path}`);
      }
    }
  }
  return true;
}

async function indexEntries(
  repositoryRoot: string,
  paths: readonly string[],
): Promise<Map<string, { mode: string; oid: string }>> {
  if (paths.length === 0) return new Map();
  const entries = new Map<string, { mode: string; oid: string }>();
  for (const batch of pathBatches(paths)) {
    const output = await requiredGit(repositoryRoot, ["ls-files", "--stage", "-z", "--", ...batch]);
    for (const record of output.toString("utf8").split("\0").filter(Boolean)) {
      const separator = record.indexOf("\t");
      if (separator < 0) throw new Error("Git returned an invalid staged entry");
      const [mode, oid, stage] = record.slice(0, separator).split(" ");
      const path = record.slice(separator + 1);
      if (stage !== "0") throw new Error(`Published input has unresolved staged changes: ${path}`);
      if (!mode || !oid || entries.has(path)) throw new Error(`Invalid staged Git entry: ${path}`);
      entries.set(path, { mode, oid });
    }
  }
  return entries;
}

function sameEntry(
  left: { mode: string; oid: string } | null,
  right: { mode: string; oid: string } | null,
): boolean {
  return left?.mode === right?.mode && left?.oid === right?.oid
    || left === null && right === null;
}

async function readImportedStateTip(repositoryRoot: string, head: string): Promise<string> {
  const result = await runGit(repositoryRoot, ["rev-parse", "--verify", "--quiet", `${IMPORTED_STATE_REF}^{commit}`]);
  if (result.code === 0) {
    const tip = result.stdout.toString("utf8").trim();
    return CommitShaSchema.parse(tip);
  }
  return head;
}

async function checkNamedInputs(
  repositoryRoot: string,
  headEntries: Map<string, GitEntry>,
  incoming: Map<string, GitEntry>,
  priorState: Map<string, GitEntry>,
  knownWrites: Map<string, string>,
): Promise<Map<string, Buffer>> {
  const paths = [...new Set([...incoming.keys(), ...priorState.keys()])];
  const stagedEntries = await indexEntries(repositoryRoot, paths);
  const incomingBlobs = await gitBlobs(repositoryRoot, [...incoming.values()].map(entry => entry.oid));
  const incomingBytes = new Map<string, Buffer>();
  for (const [path, entry] of incoming) {
    if (entry.mode !== "100644" || entry.type !== "blob") {
      throw new Error(`Published input is not a plain data file: ${path}`);
    }
    const bytes = incomingBlobs.get(entry.oid);
    if (bytes === undefined) throw new Error(`Git omitted a named input blob: ${path}`);
    incomingBytes.set(path, bytes);
  }
  const localChanges: Array<{
    path: string;
    local: Buffer;
    importedEntry: GitEntry | undefined;
    baseline: GitEntry | null;
  }> = [];
  for (const path of paths) {
    const source = incoming.get(path) ?? priorState.get(path);
    if (source !== undefined && (source.mode !== "100644" || source.type !== "blob")) {
      throw new Error(`Published input is not a plain data file: ${path}`);
    }
    const baseline = headEntries.get(path) ?? null;
    if (!sameEntry(stagedEntries.get(path) ?? null, baseline)) {
      throw new Error(`Published input has foreign staged changes: ${path}`);
    }
    const exists = await assertSafeFile(repositoryRoot, path);
    if (!exists) continue;
    const local = await readFile(join(repositoryRoot, ...path.split("/")));
    const incomingEntry = incoming.get(path);
    if (incomingEntry !== undefined && local.equals(incomingBytes.get(path)!)) continue;
    const knownDigest = knownWrites.get(path);
    if (knownDigest !== undefined
      && createHash("sha256").update(local).digest("hex") === knownDigest) continue;
    const importedEntry = priorState.get(path);
    localChanges.push({ path, local, importedEntry, baseline });
  }
  const comparisonIds = localChanges.flatMap(({ importedEntry, baseline }) => [
    ...(importedEntry === undefined ? [] : [importedEntry.oid]),
    ...(baseline === null ? [] : [baseline.oid]),
  ]);
  const comparisonBlobs = await gitBlobs(repositoryRoot, comparisonIds);
  for (const { path, local, importedEntry, baseline } of localChanges) {
    const importedBytes = importedEntry === undefined ? undefined : comparisonBlobs.get(importedEntry.oid);
    if (importedBytes !== undefined && local.equals(importedBytes)) continue;
    const baselineBytes = baseline === null ? undefined : comparisonBlobs.get(baseline.oid);
    if (baselineBytes === undefined || !local.equals(baselineBytes)) {
      throw new Error(`Published input has foreign local changes: ${path}`);
    }
  }
  return incomingBytes;
}

/**
 * Import the public files named by the observed inventory and the bounded state
 * paths resolved from committed settings, without changing HEAD or the index.
 */
export async function materializePublishedInputs(
  input: MaterializePublishedInputsInput,
): Promise<MaterializePublishedInputsResult> {
  if (!isAbsolute(input.repositoryRoot)) throw new Error("Repository root must be absolute");
  const repositoryRoot = await realpath(input.repositoryRoot);
  const requestedTip = CommitShaSchema.parse(input.observedTip);
  const identityLines = (await requiredGit(repositoryRoot, [
    "rev-parse",
    "--show-toplevel",
    `${requestedTip}^{commit}`,
    "HEAD^{commit}",
  ])).toString("utf8").trim().split(/\r?\n/);
  if (identityLines.length !== 3) throw new Error("Git returned an invalid repository identity");
  const [gitTop, resolvedTip, resolvedHead] = identityLines;
  if (!gitTop || !resolvedTip || !resolvedHead) throw new Error("Git returned an incomplete repository identity");
  const gitRoot = gitTop;
  if (await realpath(gitRoot) !== repositoryRoot) {
    throw new Error("Published input materialization requires the worktree root");
  }
  const observedTip = CommitShaSchema.parse(resolvedTip);
  const head = CommitShaSchema.parse(resolvedHead);
  const treeReader = new NamedTreeReader(repositoryRoot);
  const inventoryEntry = await treeReader.entry(observedTip, INVENTORY_PATH);
  if (inventoryEntry === null) throw new Error("Published revision has no publication inventory");
  if (inventoryEntry.mode !== "100644" || inventoryEntry.type !== "blob") {
    throw new Error("Published inventory is not a plain data file");
  }
  const inventory = validateInventory(JSON.parse(
    (await gitBlob(repositoryRoot, inventoryEntry.oid)).toString("utf8"),
  ));
  const publicInputs = [
    INVENTORY_PATH,
    ...inventory.entries
      .filter(entry => entry.root === "public")
      .map(entry => `frontend/public/${namedPath(entry.path)}`),
  ];
  const stateInputs = namedStateInputs(input.stateInputs);
  const [incomingResult, importedStateResult, knownWritesResult] = await Promise.allSettled([
    treeReader.entries(observedTip, [...publicInputs, ...stateInputs], true),
    readImportedStateTip(repositoryRoot, head),
    readKnownWrites(repositoryRoot, input.receipt),
  ]);
  if (incomingResult.status === "rejected") throw incomingResult.reason;
  if (importedStateResult.status === "rejected") throw importedStateResult.reason;
  if (knownWritesResult.status === "rejected") throw knownWritesResult.reason;
  const incoming = incomingResult.value;
  const importedStateTip = importedStateResult.value;
  const knownWrites = knownWritesResult.value;
  const missingPublicInputs = publicInputs.filter(path => !incoming.has(path));
  if (missingPublicInputs.length > 0) {
    throw new Error(`Publication inventory names absent files: ${missingPublicInputs.join(", ")}`);
  }
  const priorState = importedStateTip === observedTip
    ? new Map([...incoming].filter(([path]) => path.startsWith("state/")))
    : await treeReader.entries(importedStateTip, stateInputs);
  const headEntries = importedStateTip === head
    ? head === observedTip
      ? new Map(incoming)
      : new Map([...(await treeReader.entries(head, publicInputs)), ...priorState])
    : await treeReader.entries(
      head,
      [...new Set([...incoming.keys(), ...priorState.keys()])],
    );
  const incomingBytes = await checkNamedInputs(
    repositoryRoot, headEntries, incoming, priorState, knownWrites,
  );
  for (const [path, bytes] of incomingBytes) {
    await assertSafeFile(repositoryRoot, path);
    const target = join(repositoryRoot, ...path.split("/"));
    await mkdir(dirname(target), { recursive: true });
    await writeAtomically(target, bytes);
  }
  const removedStateInputs: string[] = [];
  for (const path of priorState.keys()) {
    if (incoming.has(path)) continue;
    if (await assertSafeFile(repositoryRoot, path)) {
      await unlink(join(repositoryRoot, ...path.split("/")));
      removedStateInputs.push(path);
    }
  }
  await requiredGit(repositoryRoot, ["update-ref", "--no-deref", IMPORTED_STATE_REF, observedTip]);
  return {
    observedTip,
    publicInputs,
    stateInputs,
    materialized: [...incomingBytes.keys()],
    removedStateInputs: removedStateInputs.sort(),
  };
}
