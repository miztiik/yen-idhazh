/** How is one latest completed digest attempt obtained through the authenticated platform client? */
import { readDigestActionsArtifacts } from "./read-digest-actions-artifacts";
import type { DigestArchiveLimits } from "./read-digest-actions-artifacts";
import { admitRetainedInventory, restoreDigestInputs } from "./restore-digest-inputs";
import type { RetainedInventory } from "./restore-digest-inputs";

/** The repository and limits are trusted startup inputs, not artifact content. */
export async function downloadRetainedDigest(input: {
  hostname: string;
  repository: string;
  sourceRunId: string;
  limits: DigestArchiveLimits;
  signal: AbortSignal;
}): Promise<{ inventory: RetainedInventory; archives: ReadonlyMap<string, Uint8Array> }> {
  const { json, list, readZip, runEndpoint: endpoint } = readDigestActionsArtifacts(input);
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
  for (const [name, artifact] of named) {
    archives.set(name, await readZip(artifact));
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
  limits: DigestArchiveLimits & { maxExpandedBytes: number; maxFileBytes: number; maxMembers: number };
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
