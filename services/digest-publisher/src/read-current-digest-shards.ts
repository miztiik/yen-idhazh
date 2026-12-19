/** Which bounded current-run worker artifacts belong to the selected shards? */
import { constants } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { readDigestSelection } from "@idhazh/common-contracts";
import { z } from "zod";

const suffixes = [".article.json", ".summary.json", ".health.json", ".eval.json", ".visual.json"] as const;
const LimitsSchema = z.strictObject({
  maxMembers: z.int().positive(),
  maxFileBytes: z.int().positive(),
  maxTotalBytes: z.int().positive(),
});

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
    const allowed = new Set(["inputs.json"]);
    for (const article of selection.articles) {
      if (article.worker_assignment !== shard) continue;
      for (const suffix of suffixes) allowed.add(`${article.item_id}${suffix}`);
    }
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
      input.signal?.throwIfAborted();
      const path = join(directory, name);
      const before = await lstat(path);
      if (before.isSymbolicLink() || !before.isFile()) throw new Error("Worker artifact member is not a plain file");
      const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        const opened = await file.stat();
        if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino
          || opened.size !== before.size) throw new Error("Worker artifact member changed while opening");
        if (opened.size > limits.maxFileBytes || totalBytes + opened.size > limits.maxTotalBytes) {
          throw new Error("Worker artifacts exceed the byte limit");
        }
        const bytes = Buffer.alloc(opened.size + 1);
        let length = 0;
        while (length < bytes.length) {
          input.signal?.throwIfAborted();
          const part = await file.read(bytes, length, bytes.length - length, length);
          if (part.bytesRead === 0) break;
          length += part.bytesRead;
        }
        const after = await file.stat();
        if (length !== opened.size || after.size !== opened.size) {
          throw new Error("Worker artifact member changed while reading");
        }
        totalBytes += length;
        members.push({ name, bytes: bytes.subarray(0, length) });
      } finally {
        await file.close();
      }
    }
    shards.push({ artifact_name: artifactName, shard, members });
  }
  return shards;
}
