/** Which authenticated source-attempt artifacts are eligible for digest recovery? */
import { createHash } from "node:crypto";
import { mkdir, open, realpath, rmdir, unlink } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { readDigestSelection } from "@idhazh/common-contracts";
import type { DigestSelectedArticlesArtifact } from "@idhazh/common-contracts";
import { ArticleSchema } from "@idhazh/common-contracts/schemas/article";
import { SummarySchema } from "@idhazh/common-contracts/schemas/summary";
import { EvalRowSchema } from "@idhazh/common-contracts/schemas/eval-row";
import { ItemHealthRowSchema } from "@idhazh/common-contracts/schemas/item-health-row";
import { VisualDecisionSchema } from "@idhazh/common-contracts/schemas/visual-decision";
import { PipelineInputsSchema } from "@idhazh/common-contracts/schemas/pipeline-inputs";
import { readRetainedArchive } from "./read-retained-archive";
import { admitDigestInput } from "../../../backend/digest-publication/src/admit-digest-input";

type JsonObject = Record<string, unknown>;
export type RetainedSource = {
  id: number;
  attempt: number;
  revision: string;
  startedAt: string;
};
export type RetainedArtifact = { id: number; digest: string };
export type RetainedInventory = {
  source: RetainedSource;
  shardCount: number;
  failedShards: ReadonlySet<number>;
  selection: RetainedArtifact;
  workers: ReadonlyMap<number, RetainedArtifact>;
  /** Sealed Work receipts by shard; a shard whose archive cannot be trusted is absent. */
  receipts: ReadonlyMap<number, RetainedArtifact>;
};
export type CompleteInventory = { total_count: number; entries: unknown[] };

function refuse(): never {
  throw new Error("Retained digest source inventory is invalid");
}

function object(value: unknown): JsonObject {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return refuse();
  return value as JsonObject;
}

function positive(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) <= 0) return refuse();
  return value as number;
}

function timestamp(value: unknown): number {
  if (typeof value !== "string"
    || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value)) return refuse();
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 19) !== value.slice(0, 19)) return refuse();
  return parsed;
}

function complete(inventory: CompleteInventory): unknown[] {
  if (!Number.isSafeInteger(inventory.total_count) || inventory.total_count < 0
    || !Array.isArray(inventory.entries) || inventory.entries.length !== inventory.total_count) return refuse();
  return inventory.entries;
}

const RECEIPTS_NAME = /^work-receipts-(0|[1-9][0-9]*)$/;

/** Receipts are evidence, not input: an archive that cannot be trusted is left out and never refuses a recovery. */
function admitReceiptArtifacts(
  entries: readonly JsonObject[],
  source: { id: number; revision: string; started: number },
  shardCount: number,
): Map<number, RetainedArtifact> {
  const named = new Map<number, JsonObject[]>();
  for (const entry of entries) {
    const shard = Number(RECEIPTS_NAME.exec(entry.name as string)![1]);
    named.set(shard, [...(named.get(shard) ?? []), entry]);
  }
  const admitted = new Map<number, RetainedArtifact>();
  for (const [shard, [artifact, ...extra]] of named) {
    if (extra.length > 0 || shard >= shardCount) continue;
    try {
      const owner = object(artifact!.workflow_run);
      const digest = artifact!.digest;
      if (artifact!.expired !== false || owner.id !== source.id || owner.head_sha !== source.revision
        || timestamp(artifact!.created_at) < source.started
        || typeof digest !== "string" || !/^sha256:[0-9a-f]{64}$/.test(digest)) continue;
      admitted.set(shard, { id: positive(artifact!.id), digest });
    } catch {
      // An untrusted receipts archive costs only its own shard's evidence.
    }
  }
  return admitted;
}

/**
 * Validate complete inventories obtained through the authenticated Actions API.
 * The caller must fetch the run first, then the jobs for that exact latest attempt,
 * and collect every page of both inventories without substituting local data.
 */
export function admitRetainedInventory(
  requestedRunId: string,
  runValue: unknown,
  jobInventory: CompleteInventory,
  artifactInventory: CompleteInventory,
): RetainedInventory {
  if (!/^[1-9][0-9]*$/.test(requestedRunId)) return refuse();
  const run = object(runValue);
  const id = positive(run.id);
  const attempt = positive(run.run_attempt);
  const revision = run.head_sha;
  const started = timestamp(run.run_started_at);
  if (String(id) !== requestedRunId || typeof revision !== "string"
    || !/^[0-9a-f]{40}$/.test(revision)
    || run.path !== ".github/workflows/digest.yml" || run.status !== "completed"
    || (run.conclusion !== "success" && run.conclusion !== "failure")) return refuse();
  const outcomes = new Map<number, boolean>();
  for (const value of complete(jobInventory)) {
    const job = object(value);
    if (typeof job.name !== "string") return refuse();
    const match = /^work \(([0-9]+)\)$/.exec(job.name);
    if (match === null) continue;
    const shard = Number(match[1]);
    if (!Number.isSafeInteger(shard) || String(shard) !== match[1]
      || typeof job.conclusion !== "string" || job.conclusion.length === 0 || outcomes.has(shard)) return refuse();
    outcomes.set(shard, job.conclusion === "success");
  }
  if (outcomes.size === 0) return refuse();
  for (let shard = 0; shard < outcomes.size; shard++) if (!outcomes.has(shard)) return refuse();

  const plannerName = `planner-article-text-${id}-${attempt}`;
  let selection: RetainedArtifact | undefined;
  const workers = new Map<number, RetainedArtifact>();
  const receiptEntries: JsonObject[] = [];
  const artifactIds = new Set<number>();
  for (const value of complete(artifactInventory)) {
    const artifact = object(value);
    if (typeof artifact.name !== "string") return refuse();
    if (RECEIPTS_NAME.test(artifact.name)) {
      receiptEntries.push(artifact);
      continue;
    }
    const match = /^items-([0-9]+)$/.exec(artifact.name);
    if (artifact.name !== plannerName && match === null) continue;
    const artifactId = positive(artifact.id);
    const owner = object(artifact.workflow_run);
    const digest = artifact.digest;
    if (artifact.expired !== false || owner.id !== id || owner.head_sha !== revision
      || timestamp(artifact.created_at) < started
      || typeof digest !== "string" || !/^sha256:[0-9a-f]{64}$/.test(digest)
      || artifactIds.has(artifactId)) return refuse();
    artifactIds.add(artifactId);
    const admitted = { id: artifactId, digest };
    if (match === null) {
      if (selection !== undefined) return refuse();
      selection = admitted;
    } else {
      const shard = Number(match[1]);
      if (!Number.isSafeInteger(shard) || String(shard) !== match[1]
        || shard >= outcomes.size || workers.has(shard)) return refuse();
      workers.set(shard, admitted);
    }
  }
  if (selection === undefined) return refuse();
  return {
    source: { id, attempt, revision, startedAt: run.run_started_at as string },
    shardCount: outcomes.size,
    failedShards: new Set([...outcomes].filter(([, success]) => !success).map(([shard]) => shard)),
    selection, workers,
    receipts: admitReceiptArtifacts(receiptEntries, { id, revision, started }, outcomes.size),
  };
}

/** Authenticate the exact downloaded ZIP bytes against the platform's artifact digest. */
export function verifyRetainedArchive(artifact: RetainedArtifact, bytes: Uint8Array): void {
  if (!/^sha256:[0-9a-f]{64}$/.test(artifact.digest)
    || `sha256:${createHash("sha256").update(bytes).digest("hex")}` !== artifact.digest) {
    throw new Error("Digest archive checksum differs from the platform digest");
  }
}

type WorkerKind = "article" | "summary" | "eval" | "health" | "visual" | "inputs";
const workerSchemas = {
  article: ArticleSchema, summary: SummarySchema, eval: EvalRowSchema,
  health: ItemHealthRowSchema, visual: VisualDecisionSchema, inputs: PipelineInputsSchema,
} satisfies Record<WorkerKind, { parse(value: unknown): object }>;
const suffixes: ReadonlyArray<readonly [string, Exclude<WorkerKind, "inputs">]> = [
  [".article.json", "article"], [".summary.json", "summary"], [".eval.json", "eval"],
  [".health.json", "health"], [".visual.json", "visual"],
];

/** Validate every retained member before staging any worker output in a fresh directory. */
export async function restoreDigestInputs(input: {
  inventory: RetainedInventory;
  archives: ReadonlyMap<string, Uint8Array>;
  destination: string;
  maxExpandedBytes: number;
  maxFileBytes: number;
  maxMembers: number;
  signal?: AbortSignal;
}): Promise<{
  source: RetainedSource;
  selection: DigestSelectedArticlesArtifact;
  shardCount: number;
  failedShards: ReadonlySet<number>;
  directory: string;
  members: readonly string[];
  completedShards: readonly {
    artifact_name: string;
    shard: number;
    members: readonly { name: string; bytes: Uint8Array }[];
  }[];
}> {
  let remainingBytes = input.maxExpandedBytes;
  let remainingMembers = input.maxMembers;
  const readArchive = async (archive: Uint8Array, only?: ReadonlySet<string>) => {
    input.signal?.throwIfAborted();
    const result = await readRetainedArchive(archive, {
      maxExpandedBytes: remainingBytes, maxFileBytes: input.maxFileBytes, maxMembers: remainingMembers,
    }, only, input.signal);
    remainingBytes -= result.expandedBytes;
    remainingMembers -= result.members;
    return result.files;
  };
  const selectedArchive = input.archives.get("selection");
  if (!selectedArchive) throw new Error("Missing planner archive");
  verifyRetainedArchive(input.inventory.selection, selectedArchive);
  const selectionMembers = await readArchive(selectedArchive, new Set(["selected-articles.json"]));
  const selectedBytes = selectionMembers.get("selected-articles.json");
  if (!selectedBytes) throw new Error("Missing selected articles");
  let raw: unknown;
  try { raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(selectedBytes)); }
  catch { throw new Error("Invalid selected articles"); }
  let selection: DigestSelectedArticlesArtifact;
  try { selection = readDigestSelection(raw, input.inventory.shardCount); }
  catch { throw new Error("Invalid selected articles"); }
  if (selection.run_id !== `${selection.date}-${input.inventory.source.id}`
    || selection.attempt !== input.inventory.source.attempt
    || selection.producer_sha !== input.inventory.source.revision) {
    throw new Error("Selected articles identify another source attempt");
  }
  const knownArchives = new Set(["selection", ...[...input.inventory.workers.keys()].map(shard => `items-${shard}`)]);
  if ([...input.archives.keys()].some(name => !knownArchives.has(name))) throw new Error("Undispatched shard archive");
  const files = new Map<string, Uint8Array>();
  const completedShards: {
    artifact_name: string;
    shard: number;
    members: { name: string; bytes: Uint8Array }[];
  }[] = [];
  for (let shard = 0; shard < input.inventory.shardCount; shard++) {
    input.signal?.throwIfAborted();
    const assigned = selection.articles.filter(article => article.worker_assignment === shard);
    const artifact = input.inventory.workers.get(shard);
    const archive = input.archives.get(`items-${shard}`);
    if (!artifact || !archive) {
      if (artifact || archive || (assigned.length > 0 && !input.inventory.failedShards.has(shard))) {
        throw new Error("Missing worker archive");
      }
      continue;
    }
    verifyRetainedArchive(artifact, archive);
    const permitted = new Map<string, {
      itemId: string;
      urlKey: string;
      sourceId: string;
      canonicalUrl: string;
      kind: Exclude<WorkerKind, "inputs">;
    }>();
    for (const article of assigned) {
      for (const [suffix, kind] of suffixes) {
        permitted.set(`${article.item_id}${suffix}`, {
          itemId: article.item_id, urlKey: article.url_key, sourceId: article.feed_id,
          canonicalUrl: article.canonical_url, kind,
        });
      }
    }
    const shardMembers: { name: string; bytes: Uint8Array }[] = [];
    for (const [name, data] of await readArchive(archive)) {
      const expected = permitted.get(name);
      if (!expected && name !== "inputs.json") throw new Error("Unplanned worker file");
      const kind = expected?.kind ?? "inputs";
      let payload: ReturnType<(typeof workerSchemas)[WorkerKind]["parse"]>;
      try {
        const raw: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data));
        payload = workerSchemas[kind].parse(raw);
      }
      catch { throw new Error("Invalid worker payload"); }
      if (expected && (!("item_id" in payload) || !("url_key" in payload)
        || payload.item_id !== expected.itemId || payload.url_key !== expected.urlKey)) {
        throw new Error("Worker payload identifies another item");
      }
      if (expected && (kind === "article" || kind === "health")
        && (!("source_id" in payload) || payload.source_id !== expected.sourceId)) {
        throw new Error("Worker payload identifies another source or URL");
      }
      if (expected && kind === "article"
        && (!("canonical_url" in payload) || payload.canonical_url !== expected.canonicalUrl)) {
        throw new Error("Worker payload identifies another source or URL");
      }
      if (expected && kind === "eval"
        && (!("source_url" in payload) || payload.source_url !== expected.canonicalUrl)) {
        throw new Error("Worker payload identifies another source or URL");
      }
      if ((kind === "eval" || kind === "health")
        && (!("run_id" in payload) || !("date" in payload)
          || payload.run_id !== selection.run_id || payload.date !== selection.date)) {
        throw new Error("Worker payload identifies another run");
      }
      if (kind === "health" && (!("machine_shard" in payload) || !("machine_job" in payload)
        || payload.machine_shard !== shard || payload.machine_job !== "work")) {
        throw new Error("Worker payload identifies another shard");
      }
      const prior = files.get(name);
      if (prior && !Buffer.from(prior).equals(data)) throw new Error("Worker shared bytes disagree");
      files.set(name, data);
      shardMembers.push({ name, bytes: data });
    }
    completedShards.push({ artifact_name: `items-${shard}`, shard, members: shardMembers });
  }
  for (const article of selection.articles) {
    if (!files.has(`${article.item_id}.article.json`)
      && suffixes.some(([suffix]) => suffix !== ".article.json" && files.has(`${article.item_id}${suffix}`))) {
      throw new Error("Worker output has no source article");
    }
  }
  if (selection.articles.length && !files.size) throw new Error("No retained worker output");

  input.signal?.throwIfAborted();
  const destination = resolve(input.destination);
  const parent = dirname(destination);
  if (await realpath(parent) !== parent || !basename(destination)) throw new Error("Unsafe staging parent");
  await mkdir(destination, { mode: 0o700 });
  const written: string[] = [];
  try {
    for (const [name, bytes] of files) {
      input.signal?.throwIfAborted();
      const handle = await open(join(destination, name), "wx", 0o600);
      written.push(name);
      try { await handle.writeFile(bytes); }
      finally { await handle.close(); }
    }
    input.signal?.throwIfAborted();
  } catch (error) {
    for (const name of written) await unlink(join(destination, name));
    await rmdir(destination);
    throw error;
  }
  return {
    source: input.inventory.source, selection, shardCount: input.inventory.shardCount,
    failedShards: input.inventory.failedShards, directory: destination,
    members: [...files.keys()].sort(), completedShards,
  };
}

export function admitRestoredDigestInputs(restored: Awaited<ReturnType<typeof restoreDigestInputs>>) {
  return admitDigestInput({
    source: {
      runId: String(restored.source.id),
      attempt: restored.source.attempt,
      revision: restored.source.revision,
    },
    selection: restored.selection,
    dispatchCount: restored.shardCount,
    accountingDate: restored.selection.date,
    completedShards: restored.completedShards,
  });
}
