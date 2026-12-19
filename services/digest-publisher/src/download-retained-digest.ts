/** How is one latest completed digest attempt obtained through the authenticated platform client? */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { admitRetainedInventory, restoreDigestInputs, verifyRetainedArchive } from "./restore-digest-inputs";
import type { CompleteInventory, RetainedInventory } from "./restore-digest-inputs";

const execute = promisify(execFile);
type Limits = {
  maxResponseBytes: number; maxArchiveBytes: number; maxTotalArchiveBytes: number; maxInventoryEntries: number;
};

function limitsValid(limits: Limits): void {
  for (const value of Object.values(limits)) {
    if (!Number.isSafeInteger(value) || value <= 0) throw new Error("Invalid retained source limits");
  }
}

function parseJson(data: Uint8Array): unknown {
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data)); }
  catch { throw new Error("Invalid retained source platform response"); }
}

/** The repository and limits are trusted startup inputs, not artifact content. */
export async function downloadRetainedDigest(input: {
  hostname: string;
  repository: string;
  sourceRunId: string;
  limits: Limits;
  signal: AbortSignal;
}): Promise<{ inventory: RetainedInventory; archives: ReadonlyMap<string, Uint8Array> }> {
  limitsValid(input.limits);
  if (!/^[A-Za-z0-9.-]+(?::[0-9]+)?$/.test(input.hostname)
    || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(input.repository)
    || !/^[1-9][0-9]*$/.test(input.sourceRunId)
    || !Number.isSafeInteger(Number(input.sourceRunId))) throw new Error("Invalid retained source identity");
  const api = async (endpoint: string, maxBuffer: number): Promise<Uint8Array> => {
    const result = await execute("gh", ["api", "--hostname", input.hostname, `repos/${input.repository}/${endpoint}`], {
      encoding: "buffer", maxBuffer, signal: input.signal,
    });
    return result.stdout;
  };
  const json = async (endpoint: string): Promise<unknown> =>
    parseJson(await api(endpoint, input.limits.maxResponseBytes));
  const list = async (endpoint: string, key: "jobs" | "artifacts"): Promise<CompleteInventory> => {
    const entries: unknown[] = [];
    let total: number | undefined;
    for (let page = 1; ; page++) {
      const value = await json(`${endpoint}?per_page=100&page=${page}`);
      if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid platform inventory");
      const record = value as Record<string, unknown>;
      if (!Number.isSafeInteger(record.total_count) || (record.total_count as number) < 0
        || (record.total_count as number) > input.limits.maxInventoryEntries
        || !Array.isArray(record[key])) throw new Error("Invalid platform inventory");
      if (total !== undefined && total !== record.total_count) throw new Error("Platform inventory changed during pagination");
      total = record.total_count as number;
      const batch = record[key] as unknown[];
      entries.push(...batch);
      if (entries.length > total) throw new Error("Platform inventory exceeds its count");
      if (entries.length === total) return { total_count: total, entries };
      if (batch.length === 0) throw new Error("Platform inventory ended early");
    }
  };
  const endpoint = `actions/runs/${input.sourceRunId}`;
  const run = await json(endpoint);
  if (run === null || typeof run !== "object" || Array.isArray(run)) throw new Error("Invalid source run");
  const attempt = (run as Record<string, unknown>).run_attempt;
  if (!Number.isSafeInteger(attempt) || (attempt as number) < 1) throw new Error("Invalid source attempt");
  const attemptRun = await json(`${endpoint}/attempts/${attempt}`);
  if (attemptRun === null || typeof attemptRun !== "object" || Array.isArray(attemptRun)) {
    throw new Error("Invalid source attempt");
  }
  const attemptRecord = attemptRun as Record<string, unknown>;
  const initial = run as Record<string, unknown>;
  if (attemptRecord.id !== initial.id || attemptRecord.run_attempt !== initial.run_attempt
    || attemptRecord.head_sha !== initial.head_sha) throw new Error("Source attempt does not match latest run");
  const jobs = await list(`${endpoint}/attempts/${attempt}/jobs`, "jobs");
  const artifacts = await list(`${endpoint}/artifacts`, "artifacts");
  const inventory = admitRetainedInventory(input.sourceRunId, attemptRun, jobs, artifacts);
  const archives = new Map<string, Uint8Array>();
  const named = [["selection", inventory.selection] as const,
    ...[...inventory.workers].map(([shard, artifact]) => [`items-${shard}`, artifact] as const)];
  let downloaded = 0;
  for (const [name, artifact] of named) {
    const remaining = input.limits.maxTotalArchiveBytes - downloaded;
    if (remaining <= 0) throw new Error("Retained archive total exceeds its limit");
    const bytes = await api(`actions/artifacts/${artifact.id}/zip`, Math.min(remaining, input.limits.maxArchiveBytes));
    downloaded += bytes.length;
    verifyRetainedArchive(artifact, bytes);
    archives.set(name, bytes);
  }
  const latest = await json(endpoint);
  if (latest === null || typeof latest !== "object" || Array.isArray(latest)) throw new Error("Invalid source run");
  const check = latest as Record<string, unknown>;
  if (check.id !== inventory.source.id || check.run_attempt !== inventory.source.attempt
    || check.head_sha !== inventory.source.revision
    || check.status !== "completed" || check.path !== ".github/workflows/digest.yml"
    || (check.conclusion !== "success" && check.conclusion !== "failure")) {
    throw new Error("Retained source changed during download");
  }
  return { inventory, archives };
}

/** Download and stage one authenticated latest attempt; no caller or service is activated here. */
export async function restoreRetainedDigest(input: {
  hostname: string;
  repository: string;
  sourceRunId: string;
  limits: Limits & { maxExpandedBytes: number; maxFileBytes: number; maxMembers: number };
  signal: AbortSignal;
  destination: string;
}): ReturnType<typeof restoreDigestInputs> {
  const { inventory, archives } = await downloadRetainedDigest(input);
  if (input.signal.aborted) throw input.signal.reason;
  return restoreDigestInputs({
    inventory, archives, destination: input.destination,
    maxExpandedBytes: input.limits.maxExpandedBytes, maxFileBytes: input.limits.maxFileBytes,
    maxMembers: input.limits.maxMembers, signal: input.signal,
  });
}
