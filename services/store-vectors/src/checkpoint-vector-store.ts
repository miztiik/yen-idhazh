/** Which snapshot files does the store leave in its directory? */
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { partitionIs } from "./build-row-filter";
import { VECTOR_CONTRACT_VERSION, type CheckpointVectorStoreResult } from "./declare-vector-contracts";
import { keptWeeks, lapsedWeeks, physicalTableName, tableFileName } from "./name-table-partition";
import { loadPartitions, partitionFilter, type StoreTable, type VectorStore } from "./open-vector-store";
import { TABLE_FILE_VERSION, writeTableFile } from "./pack-table-file";

export type Checkpoint = { result: CheckpointVectorStoreResult; bytes: number; largestFileBytes: number };

async function exportRows(table: StoreTable, partition: string) {
  const query = table.lance!.query().select(table.spec.columns.map(column => column.name));
  const predicate = partitionFilter(partition);
  return (predicate === undefined ? query : query.where(predicate)).toArrow();
}

/**
 * Writes each table that changed and deletes the files of weeks past retention, emptied tables and stale weeks
 * or hot tables. A stale month's file stays: it may be the only copy of its rows.
 */
export async function checkpointVectorStore(store: VectorStore, now: Date): Promise<Checkpoint> {
  // A file that arrived after its month was written is merged, or refuses the checkpoint, before any file changes.
  for (const table of store.tables.values()) {
    for (const [partition, state] of table.partitions) {
      if (table.spec.partition?.by === "month" && state === "new") await loadPartitions(store, table, [partition]);
    }
  }
  const oldestKept = keptWeeks(now, store.config.story_weeks)[0]!;
  const lapsed = lapsedWeeks(now, store.config.story_weeks);
  const files: CheckpointVectorStoreResult["files"] = [];
  const removed: string[] = [];
  let bytes = 0;
  let largestFileBytes = 0;
  const remove = async (file: string) => {
    const path = join(store.directory, file);
    if (!await Bun.file(path).exists()) return;
    await rm(path);
    removed.push(file);
  };
  for (const table of store.tables.values()) {
    if (table.spec.partition?.by === "iso_week") {
      for (const week of lapsed.filter(week => !table.partitions.has(week))) await remove(tableFileName(table.spec.file, week));
    }
    for (const partition of [...table.partitions.keys()].sort()) {
      const state = table.partitions.get(partition)!;
      if (state === "stale" && table.spec.partition?.by === "month") continue;
      const file = tableFileName(table.spec.file, partition);
      const expired = table.spec.partition?.by === "iso_week" && partition < oldestKept;
      if (expired) await table.lance?.delete(partitionIs(partition));
      const rows = expired || state === "stale" || table.lance === null ? 0
        : await table.lance.countRows(partitionFilter(partition));
      if (rows === 0) {
        await remove(file);
        table.partitions.delete(partition);
        continue;
      }
      const name = physicalTableName(table.name, partition);
      if (state !== "saved") {
        const size = await writeTableFile(join(store.directory, file),
          { version: TABLE_FILE_VERSION, table: name, recipe: store.recipe, rows }, await exportRows(table, partition));
        bytes += size;
        largestFileBytes = Math.max(largestFileBytes, size);
        table.partitions.set(partition, "saved");
      }
      files.push({ file, table: name, rows });
    }
  }
  return { result: { version: VECTOR_CONTRACT_VERSION, files, removed }, bytes, largestFileBytes };
}
