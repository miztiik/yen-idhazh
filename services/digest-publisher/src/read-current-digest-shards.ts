/** Which bounded current-run worker artifacts belong to the selected shards? */
import { lstat, opendir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { readDigestSelection } from "@idhazh/common-contracts";
import { z } from "zod";
import { readBoundedWorkerFile } from "./read-bounded-worker-file";

const suffixes = [".article.json", ".summary.json", ".health.json", ".eval.json", ".visual.json"] as const;
const LimitsSchema = z.strictObject({
  maxMembers: z.int().positive(),
  maxFileBytes: z.int().positive(),
  maxTotalBytes: z.int().positive(),
});

export function plannedWorkerMembers(selection: ReturnType<typeof readDigestSelection>, shard: number) {
  const allowed = new Set(["inputs.json"]);
  for (const article of selection.articles) {
    if (article.worker_assignment === shard) {
      for (const suffix of suffixes) allowed.add(`${article.item_id}${suffix}`);
    }
  }
  return allowed;
}

export async function readCurrentDigestShards(input: {
  artifactRoot: string;
  selection: unknown;
  dispatchCount: number;
  limits: z.input<typeof LimitsSchema>;
  signal?: AbortSignal;
}): Promise<{
  artifact_name: string;
  shard: number;
  members: { name: string; bytes: Uint8Array }[];
}[]> {
  const limits = LimitsSchema.parse(input.limits);
  const selection = readDigestSelection(input.selection, input.dispatchCount);
  const root = await realpath(input.artifactRoot);
  const shards = [];
  let totalBytes = 0;
  let totalMembers = 0;
  for (let shard = 0; shard < input.dispatchCount; shard++) {
    input.signal?.throwIfAborted();
    const artifactName = `items-${shard}`;
    const directory = join(root, artifactName);
    let info;
    try {
      info = await lstat(directory);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") continue;
      throw error;
    }
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error("Worker artifact is not a plain directory");
    const allowed = plannedWorkerMembers(selection, shard);
    const found = new Set<string>();
    for await (const entry of await opendir(directory)) {
      input.signal?.throwIfAborted();
      totalMembers++;
      if (totalMembers > limits.maxMembers) throw new Error("Worker artifacts exceed the member limit");
      if (!entry.isFile() || !allowed.has(entry.name)) {
        throw new Error("Worker artifact contains an unexpected or nonregular member");
      }
      found.add(entry.name);
    }
    const members: { name: string; bytes: Uint8Array }[] = [];
    for (const name of allowed) {
      if (!found.has(name)) continue;
      const bytes = await readBoundedWorkerFile(
        join(directory, name), Math.min(limits.maxFileBytes, limits.maxTotalBytes - totalBytes), input.signal,
      );
      totalBytes += bytes.byteLength;
      members.push({ name, bytes });
    }
    shards.push({ artifact_name: artifactName, shard, members });
  }
  return shards;
}
