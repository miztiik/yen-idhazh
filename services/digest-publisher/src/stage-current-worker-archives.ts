/** Expand only this planner matrix's digest-verified current ZIPs into separate worker directories. */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { readDigestSelection } from "@idhazh/common-contracts";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import { plannedWorkerMembers } from "./read-current-digest-shards";
import type { readDigestIntakeSettings } from "./read-digest-intake-settings";
import { readRetainedArchive } from "./read-retained-archive";

type IntakeLimits = Awaited<ReturnType<typeof readDigestIntakeSettings>>;

export async function stageCurrentWorkerArchives(input: {
  archives: AsyncIterable<{ shard: number; bytes: Uint8Array }> | Iterable<{ shard: number; bytes: Uint8Array }>;
  artifactRoot: string;
  selection: ReturnType<typeof readDigestSelection>;
  dispatchCount: number;
  limits: IntakeLimits["work"];
  signal: AbortSignal;
}) {
  const seen = new Set<number>();
  const { limits } = input;
  let expanded = 0, members = 0;
  for await (const { shard, bytes: archive } of input.archives) {
    input.signal.throwIfAborted();
    if (!Number.isSafeInteger(shard) || shard < 0 || shard >= input.dispatchCount || seen.has(shard)) {
      throw new Error("Current download contains an unexpected worker archive");
    }
    seen.add(shard);
    const allowed = plannedWorkerMembers(input.selection, shard);
    const content = await readRetainedArchive(archive, {
      maxExpandedBytes: limits.maxTotalBytes - expanded, maxFileBytes: limits.maxFileBytes,
      maxMembers: limits.maxMembers - members,
    }, allowed, input.signal);
    if (content.members !== content.files.size) throw new Error("Current archive contains an unplanned member");
    expanded += content.expandedBytes;
    members += content.members;
    const directory = join(input.artifactRoot, `items-${shard}`);
    await mkdir(directory, { mode: 0o700 });
    for (const member of allowed) {
      input.signal.throwIfAborted();
      const bytes = content.files.get(member);
      if (bytes !== undefined) await writeAtomically(join(directory, member), bytes);
    }
  }
}
