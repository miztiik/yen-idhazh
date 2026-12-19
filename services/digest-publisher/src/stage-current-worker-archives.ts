/** Expand only this planner matrix's digest-verified current ZIPs into separate worker directories. */
import { mkdir, opendir } from "node:fs/promises";
import { join } from "node:path";
import type { readDigestSelection } from "@idhazh/common-contracts";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import { readBoundedWorkerFile } from "./read-bounded-worker-file";
import { plannedWorkerMembers } from "./read-current-digest-shards";
import type { readDigestIntakeSettings } from "./read-digest-intake-settings";
import { readRetainedArchive } from "./read-retained-archive";

type IntakeLimits = Awaited<ReturnType<typeof readDigestIntakeSettings>>;

export async function stageCurrentWorkerArchives(input: {
  archiveRoot: string;
  artifactRoot: string;
  selection: ReturnType<typeof readDigestSelection>;
  dispatchCount: number;
  limits: IntakeLimits;
  signal: AbortSignal;
}) {
  const available = new Set<string>();
  const { work, retained } = input.limits;
  for await (const entry of await opendir(input.archiveRoot)) {
    input.signal.throwIfAborted();
    const shard = /^items-(0|[1-9][0-9]*)\.zip$/.exec(entry.name)?.[1];
    if (!entry.isFile() || shard === undefined || Number(shard) >= input.dispatchCount) {
      throw new Error("Current download contains an unexpected worker archive");
    }
    available.add(entry.name);
  }
  let archived = 0, expanded = 0, members = 0;
  for (let shard = 0; shard < input.dispatchCount; shard++) {
    const name = `items-${shard}`;
    const filename = `${name}.zip`;
    if (!available.has(filename)) continue;
    const maximumBytes = Math.min(retained.maxArchiveBytes, retained.maxTotalArchiveBytes - archived);
    const archive = await readBoundedWorkerFile(join(input.archiveRoot, filename), maximumBytes, input.signal);
    archived += archive.byteLength;
    const allowed = plannedWorkerMembers(input.selection, shard);
    const content = await readRetainedArchive(archive, {
      maxExpandedBytes: work.maxTotalBytes - expanded, maxFileBytes: work.maxFileBytes,
      maxMembers: work.maxMembers - members,
    }, allowed, input.signal);
    if (content.members !== content.files.size) throw new Error("Current archive contains an unplanned member");
    expanded += content.expandedBytes;
    members += content.members;
    const directory = join(input.artifactRoot, name);
    await mkdir(directory, { mode: 0o700 });
    for (const member of allowed) {
      input.signal.throwIfAborted();
      const bytes = content.files.get(member);
      if (bytes !== undefined) await writeAtomically(join(directory, member), bytes);
    }
  }
}
