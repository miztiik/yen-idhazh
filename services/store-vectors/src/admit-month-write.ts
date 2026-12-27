/** May a request write one month of a monthly table? */
import { join } from "node:path";
import { SnapshotDraftSchema } from "@idhazh/persist-state/contracts";
import { SNAPSHOT_DRAFT_FILE } from "@idhazh/persist-state/directory";
import { physicalTableName, tableFileName } from "./name-table-partition";
import type { StoreTable, VectorStore } from "./open-vector-store";
import { VectorRefusal } from "./refuse-vector-request";

// Persist-state's draft lists as carried every snapshot file it has not downloaded into the directory.
async function isCarried(directory: string, file: string): Promise<boolean> {
  const draft = Bun.file(join(directory, SNAPSHOT_DRAFT_FILE));
  if (!await draft.exists()) return false;
  try {
    return SnapshotDraftSchema.parse(await draft.json()).carried_files.includes(file);
  } catch (error) {
    throw new VectorRefusal("VECTOR_SNAPSHOT_UNREADABLE", `${SNAPSHOT_DRAFT_FILE}: breaks its contract`, { cause: error });
  }
}

/**
 * False for a month made under another recipe that the request does not replace. A month the snapshot
 * holds but this job has not loaded is refused, because saving it would publish its new rows alone.
 */
export async function admitWrite(
  store: VectorStore, table: StoreTable, month: string | null, replaceStale = false,
): Promise<boolean> {
  if (month === null) return true;
  const state = table.partitions.get(month);
  if (state === "stale") return replaceStale;
  if (state === undefined && await isCarried(store.directory, tableFileName(table.spec.file, month))) {
    throw new VectorRefusal("VECTOR_MONTH_NOT_LOADED", `${physicalTableName(table.name, month)}: load it before writing it`);
  }
  return true;
}
