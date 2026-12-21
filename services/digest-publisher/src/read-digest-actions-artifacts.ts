/** Read only bounded authenticated Actions metadata and ZIP bytes for one digest source. */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { verifyRetainedArchive } from "./restore-digest-inputs";
import type { CompleteInventory, RetainedArtifact } from "./restore-digest-inputs";

const execute = promisify(execFile);
export type DigestArchiveLimits = {
  maxResponseBytes: number; maxArchiveBytes: number; maxTotalArchiveBytes: number; maxInventoryEntries: number;
};

export function readDigestActionsArtifacts(input: {
  hostname: string;
  repository: string;
  sourceRunId: string;
  limits: DigestArchiveLimits;
  signal: AbortSignal;
}) {
  const { limits, signal } = input;
  for (const value of Object.values(limits)) {
    if (!Number.isSafeInteger(value) || value <= 0) throw new Error("Invalid Actions artifact limits");
  }
  if (!/^[A-Za-z0-9.-]+(?::[0-9]+)?$/.test(input.hostname)
    || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(input.repository)
    || !/^[1-9][0-9]*$/.test(input.sourceRunId)
    || !Number.isSafeInteger(Number(input.sourceRunId))) throw new Error("Invalid Actions artifact source identity");
  const api = async (endpoint: string, maxBuffer: number): Promise<Uint8Array> => {
    signal.throwIfAborted();
    const result = await execute("gh", ["api", "--hostname", input.hostname, `repos/${input.repository}/${endpoint}`], {
      encoding: "buffer", maxBuffer, signal,
    });
    return result.stdout;
  };
  const json = async (endpoint: string): Promise<unknown> => {
    const bytes = await api(endpoint, limits.maxResponseBytes);
    try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
    catch { throw new Error("Invalid digest Actions response"); }
  };
  const list = async (endpoint: string, key: "jobs" | "artifacts"): Promise<CompleteInventory> => {
    const entries: unknown[] = [];
    let total: number | undefined;
    for (let page = 1; ; page++) {
      const value = await json(`${endpoint}?per_page=100&page=${page}`);
      if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid platform inventory");
      const record = value as Record<string, unknown>;
      if (!Number.isSafeInteger(record.total_count) || (record.total_count as number) < 0
        || (record.total_count as number) > limits.maxInventoryEntries
        || !Array.isArray(record[key])) throw new Error("Invalid platform inventory");
      if (total !== undefined && total !== record.total_count) throw new Error("Platform inventory changed during pagination");
      total = record.total_count as number;
      entries.push(...record[key]);
      if (entries.length > total) throw new Error("Platform inventory exceeds its count");
      if (entries.length === total) return { total_count: total, entries };
      if (record[key].length === 0) throw new Error("Platform inventory ended early");
    }
  };
  let downloaded = 0;
  async function readZip(artifact: RetainedArtifact) {
    const remaining = limits.maxTotalArchiveBytes - downloaded;
    if (remaining <= 0) throw new Error("Digest archive total exceeds its limit");
    const bytes = await api(`actions/artifacts/${artifact.id}/zip`, Math.min(remaining, limits.maxArchiveBytes));
    verifyRetainedArchive(artifact, bytes);
    downloaded += bytes.byteLength;
    return bytes;
  }
  return { json, list, readZip, runEndpoint: `actions/runs/${input.sourceRunId}` };
}
