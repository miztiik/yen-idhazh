/** Which tables does one open store hold, and how do they come out of the snapshot directory? */
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { connect, Index, rerankers, type Connection, type Table as LanceTable } from "@lancedb/lancedb";
import type { Table } from "apache-arrow";
import { partitionIs } from "./build-row-filter";
import { fileSchema, PARTITION_COLUMN, sameColumns } from "./declare-table-schema";
import type { EncoderRecipe } from "./declare-vector-contracts";
import { arrow } from "./load-arrow-library";
import type { TableSpec, VectorConfig } from "./load-vector-config";
import { keptWeeks, physicalTableName, tableFileName } from "./name-table-partition";
import { readTableFile } from "./pack-table-file";
import { refuseRequest, VectorRefusal } from "./refuse-vector-request";

/** saved: as its file holds it. changed: differs from its file. new: no file yet. stale: the file has another recipe. */
export type PartitionState = "saved" | "changed" | "new" | "stale";

export type StoreTable = {
  name: string;
  spec: TableSpec;
  lance: LanceTable | null;
  // Keyed by week or month, or "" for a table with no partition.
  partitions: Map<string, PartitionState>;
};

export type VectorStore = {
  config: VectorConfig;
  directory: string;
  recipe: EncoderRecipe;
  recipeDigest: string;
  db: Connection;
  reranker: rerankers.RRFReranker;
  tables: Map<string, StoreTable>;
  // Since the open, for the checkpoint's report.
  written: number;
  retired: number;
  staleFound: (table: string) => void;
};

export function digestRecipe(recipe: EncoderRecipe): string {
  return new Bun.CryptoHasher("sha256")
    .update(JSON.stringify(Object.fromEntries(Object.entries(recipe).sort()))).digest("hex");
}

const hasVectors = (spec: TableSpec) => spec.columns.some(column => column.type === "vector" || column.type === "vector_list");

export function partitionFilter(partition: string): string | undefined {
  return partition === "" ? undefined : partitionIs(partition);
}

export function markChanged(table: StoreTable, partition: string): void {
  const state = table.partitions.get(partition);
  table.partitions.set(partition, state === undefined || state === "new" ? "new" : "changed");
}

export async function ensureIndexes(store: VectorStore, table: StoreTable): Promise<void> {
  const { lance, spec } = table;
  if (lance === null) return;
  const indexed = new Set((await lance.listIndices()).flatMap(index => index.columns));
  if (spec.full_text !== null && !indexed.has(spec.full_text)) {
    await lance.createIndex(spec.full_text, { config: Index.fts({ withPosition: false }) });
  }
  const unindexed = spec.columns.filter(column => column.type === "vector" && !indexed.has(column.name));
  if (unindexed.length === 0 || await lance.countRows() <= store.config.ann_index_above_rows) return;
  for (const column of unindexed) await lance.createIndex(column.name, { config: Index.ivfFlat({ distanceType: "cosine" }) });
}

/** Reads the saved files of these partitions that the store does not already hold. */
export async function loadPartitions(store: VectorStore, table: StoreTable, partitions: readonly string[]): Promise<void> {
  const dimensions = store.recipe.dimensions;
  const loaded: Table[] = [];
  const late: Table[] = [];
  for (const partition of partitions) {
    const state = table.partitions.get(partition);
    if (state !== undefined && state !== "new") continue;
    const path = join(store.directory, tableFileName(table.spec.file, partition));
    if (!await Bun.file(path).exists()) continue;
    const name = physicalTableName(table.name, partition);
    const { description, rows } = await readTableFile(path, name);
    if (hasVectors(table.spec) && digestRecipe(description.recipe) !== store.recipeDigest) {
      // Rows were written here before this file arrived, so saving them would overwrite it.
      if (state === "new") {
        throw new VectorRefusal("VECTOR_STALE_MONTH", `${name}: another recipe's file arrived after a write; open again`);
      }
      table.partitions.set(partition, "stale");
      store.staleFound(name);
      continue;
    }
    if (!sameColumns(rows.schema, fileSchema(table.spec, dimensions))) {
      throw new VectorRefusal("VECTOR_SNAPSHOT_UNREADABLE", `${name}: columns differ from the declared table`);
    }
    const partitioned = partition === "" ? rows : rows.assign(new arrow.Table({
      [PARTITION_COLUMN]: arrow.vectorFromArray(Array<string>(rows.numRows).fill(partition), new arrow.Utf8()),
    }));
    // A month written before its file arrived keeps its new rows over the saved ones.
    (state === "new" ? late : loaded).push(partitioned);
    table.partitions.set(partition, state === "new" ? "changed" : "saved");
  }
  for (const rows of loaded) {
    if (table.lance === null) table.lance = await store.db.createTable(table.name, rows);
    else await table.lance.add(rows);
  }
  for (const rows of late) {
    await table.lance!.mergeInsert([table.spec.key, PARTITION_COLUMN]).whenNotMatchedInsertAll().execute(rows);
  }
  if (loaded.length > 0) await ensureIndexes(store, table);
}

export async function selectTable(store: VectorStore, name: string, month: string | null): Promise<StoreTable> {
  const table = store.tables.get(name);
  if (table === undefined) refuseRequest("table: not declared");
  const monthly = table.spec.partition?.by === "month";
  if (monthly !== (month !== null)) {
    refuseRequest(monthly ? "month: a monthly table needs one" : "month: only a monthly table takes one");
  }
  if (month !== null) await loadPartitions(store, table, [month]);
  return table;
}

/** The weeks or month made under another recipe, which are not read: the month asked, or all of them. */
export function staleParts(table: StoreTable, month: string | null = null): string[] {
  return [...table.partitions]
    .filter(([partition, state]) => state === "stale" && (month === null || partition === month))
    .map(([partition]) => physicalTableName(table.name, partition));
}

export async function describeStore(store: VectorStore): Promise<{ tables: { table: string; rows: number }[]; stale: string[] }> {
  const tables: { table: string; rows: number }[] = [];
  for (const table of store.tables.values()) {
    for (const [partition, state] of table.partitions) {
      if (state === "stale") continue;
      tables.push({
        table: physicalTableName(table.name, partition),
        rows: await table.lance!.countRows(partitionFilter(partition)),
      });
    }
  }
  return { tables, stale: [...store.tables.values()].flatMap(table => staleParts(table)) };
}

export async function closeVectorStore(store: VectorStore): Promise<void> {
  for (const table of store.tables.values()) table.lance?.close();
  store.db.close();
}

export async function openVectorStore(input: {
  config: VectorConfig;
  directory: string;
  recipe: EncoderRecipe;
  now: Date;
  staleFound: (table: string) => void;
}): Promise<VectorStore> {
  const { config, directory, recipe, now } = input;
  if (recipe.precision !== config.precision) refuseRequest(`recipe.precision: the store holds ${config.precision}`);
  const found = await stat(directory).catch(() => null);
  if (!found?.isDirectory()) refuseRequest("directory: not a directory");
  const store: VectorStore = {
    config, directory, recipe, recipeDigest: digestRecipe(recipe),
    // The working tables live in memory; only a checkpoint writes files.
    db: await connect("memory://"),
    reranker: await rerankers.RRFReranker.create(config.rrf_k),
    tables: new Map(Object.entries(config.tables).map(([name, spec]) =>
      [name, { name, spec, lance: null, partitions: new Map<string, PartitionState>() }])),
    written: 0, retired: 0,
    staleFound: input.staleFound,
  };
  try {
    for (const table of store.tables.values()) {
      // A monthly table loads each month when a request names it.
      if (table.spec.partition?.by === "month") continue;
      await loadPartitions(store, table, table.spec.partition === null ? [""] : keptWeeks(now, config.story_weeks));
    }
  } catch (error) {
    await closeVectorStore(store);
    throw error;
  }
  return store;
}
