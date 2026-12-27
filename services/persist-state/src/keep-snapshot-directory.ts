/** Which job directory holds one loaded snapshot and the draft of its successor? */
import { randomBytes } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { retireLegacyConsumedFacts, SnapshotDraftSchema, type SnapshotDraft } from "./declare-state-contracts";
import { StateRefusal } from "./refuse-state-request";

export const STATE_WORK_DIRECTORY = "backend/var/persist-state";
export const SNAPSHOT_DRAFT_FILE = "snapshot-draft.json";

export type SnapshotDirectory = Readonly<{ relative: string; path: string }>;

export async function createSnapshotDirectory(root: string, workDirectory: string): Promise<SnapshotDirectory> {
  const relative = `${workDirectory}/snapshot-${randomBytes(6).toString("hex")}`;
  const path = join(root, relative);
  await mkdir(path, { recursive: true });
  return { relative, path };
}

/** A directory an earlier load created here; any other path is refused. */
export function openSnapshotDirectory(root: string, workDirectory: string, relative: string): SnapshotDirectory {
  const name = relative.startsWith(`${workDirectory}/`) ? relative.slice(workDirectory.length + 1) : "";
  if (!/^snapshot-[0-9a-f]{12}$/.test(name)) {
    throw new StateRefusal("STATE_INVALID_REQUEST", "the directory is not one a load returned");
  }
  return { relative, path: join(root, relative) };
}

export async function readSnapshotDraft(directory: SnapshotDirectory): Promise<SnapshotDraft> {
  try {
    return SnapshotDraftSchema.parse(
      retireLegacyConsumedFacts(await Bun.file(join(directory.path, SNAPSHOT_DRAFT_FILE)).json()),
    );
  } catch (error) {
    throw new StateRefusal("STATE_SNAPSHOT_INVALID", "the snapshot draft is missing or breaks its contract", { cause: error });
  }
}

export async function writeSnapshotDraft(directory: SnapshotDirectory, draft: SnapshotDraft): Promise<void> {
  const file = join(directory.path, SNAPSHOT_DRAFT_FILE);
  await writeFile(`${file}.tmp`, `${JSON.stringify(SnapshotDraftSchema.parse(draft), null, 2)}\n`);
  await rename(`${file}.tmp`, file);
}
