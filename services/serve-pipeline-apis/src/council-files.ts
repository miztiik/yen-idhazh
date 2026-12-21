/** Read exact admitted Council files and derive named, symlink-free slots. */
import { createHash } from "node:crypto";
import { lstat, mkdir, open } from "node:fs/promises";
import { uptime } from "node:os";
import { join } from "node:path";
import type { CouncilCell } from "@idhazh/common-contracts";

export const COUNCIL_DIRECTORY = "backend/var/council";
export class PreparedWorkRefused extends Error {}

// OS uptime is shared across processes and exposed in whole seconds.
export const councilHostUptimeMs = () => Math.floor(uptime()) * 1_000;

export function measureBytes(bytes: Uint8Array) {
  return { size_bytes: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex") };
}
type FileBytes = ReturnType<typeof measureBytes>;
export class CouncilFileMismatch extends PreparedWorkRefused {
  constructor(readonly expected: FileBytes, readonly observed: FileBytes) {
    super("Ready bytes differ from their receipt");
  }
}

export function councilShardSlots(cell: CouncilCell, trial: boolean) {
  const { run_id: run, attempt, date, judge_id: judge, shard } = cell;
  const invocation = trial ? `trials/${run}/${attempt}/${judge}` : `runs/${run}/${attempt}`;
  const scratch = trial ? `scratch/${date}` : date;
  return {
    invocation,
    bundle: `${COUNCIL_DIRECTORY}/outgoing/shard-${judge}-${date}-${shard}`,
    event: `events/${judge}/${date}/${shard}.jsonl`,
    receipt: `${date}/preparation/${judge}/receipt.json`,
    manifest: `${date}/reports/${judge}/${shard}.json`,
    outcome: `${scratch}/outcomes/${judge}/${shard}.csv`,
    scratch,
  };
}

function pathParts(relative: string): string[] {
  const parts = relative.split("/");
  if (parts.some(part => !part || part === "." || part === ".." || /[\\:\x00-\x1f]/.test(part))) {
    throw new PreparedWorkRefused("Unsafe Council slot");
  }
  return parts;
}

async function checkParents(root: string, parts: readonly string[], create: boolean): Promise<string> {
  let parent = root;
  for (const part of parts) {
    parent = join(parent, part);
    const existing = await lstat(parent, { throwIfNoEntry: false });
    if (existing === undefined && create) {
      await mkdir(parent, { recursive: true });
    }
    if (!(await lstat(parent)).isDirectory()) {
      throw new PreparedWorkRefused("Council slot is not under regular directories");
    }
  }
  return parent;
}

export const ensureCouncilDirectory = (root: string, relative: string) =>
  checkParents(root, pathParts(relative), true);

export async function readCouncilFile(root: string, relative: string, size?: number, maximum?: number): Promise<Buffer> {
  const parts = pathParts(relative);
  const parent = await checkParents(root, parts.slice(0, -1), false);
  const target = join(parent, parts.at(-1)!);
  const before = await lstat(target);
  if (!before.isFile() || (size !== undefined && before.size !== size)
    || (maximum !== undefined && before.size > maximum)) {
    throw new PreparedWorkRefused("Council file type or length differs from its declaration");
  }
  const handle = await open(target, "r");
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino
      || opened.size !== before.size) {
      throw new PreparedWorkRefused("Council file changed while opening it");
    }
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

export async function readDeclaredCouncilFile(
  root: string, invocation: string, file: { path: string; size_bytes: number; sha256: string },
) {
  return readCouncilBytesWithProof(root, `${invocation}/${file.path}`, file);
}

export async function readCouncilBytesWithProof(root: string, path: string, expected: FileBytes) {
  // A changed control file can still be fingerprinted, but not read without a size bound.
  const bytes = await readCouncilFile(root, path, undefined, Math.max(1_048_576, expected.size_bytes));
  const evidence = measureBytes(bytes);
  if (evidence.sha256 !== expected.sha256 || evidence.size_bytes !== expected.size_bytes) {
    const { size_bytes, sha256 } = expected;
    throw new CouncilFileMismatch({ size_bytes, sha256 }, evidence);
  }
  return bytes;
}

export async function councilDestination(root: string, relative: string, exists = false): Promise<string> {
  const parts = pathParts(relative);
  const parent = await checkParents(root, parts.slice(0, -1), true);
  const target = join(parent, parts.at(-1)!);
  const info = await lstat(target, { throwIfNoEntry: false });
  if (info !== undefined && (!exists || !info.isFile())) {
    throw new PreparedWorkRefused("Council destination already exists or is not regular");
  }
  return target;
}
