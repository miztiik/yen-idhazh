/** Which rows does one upsert write, and which does it refuse? */
import { admitWrite } from "./admit-month-write";
import { toArrowRows } from "./convert-vector-rows";
import { checkRows, PARTITION_COLUMN, workingSchema, type Row } from "./declare-table-schema";
import {
  VECTOR_CONTRACT_VERSION, type UpsertVectorRowsRequest, type UpsertVectorRowsResult,
} from "./declare-vector-contracts";
import type { TableSpec } from "./load-vector-config";
import { isoWeekOf, keptWeeks, physicalTableName } from "./name-table-partition";
import { ensureIndexes, markChanged, selectTable, type StoreTable, type VectorStore } from "./open-vector-store";
import { locateRows } from "./read-vector-rows";
import { refuseRequest } from "./refuse-vector-request";

export type RowWrite = { row: Row; partition: string; previous?: string | undefined };

export function partitionOf(spec: TableSpec, row: Row, month: string | null): string {
  if (spec.partition?.by === "iso_week") return isoWeekOf(new Date(row[spec.partition.column] as string));
  return month ?? "";
}

/** A revision names what made the vector: the recipe and the text that was embedded. */
export function reviseText(recipeDigest: string, text: string): string {
  return new Bun.CryptoHasher("sha256").update(`${recipeDigest}\n${text}`).digest("hex");
}

export async function writeRows(store: VectorStore, table: StoreTable, writes: readonly RowWrite[]): Promise<void> {
  if (writes.length === 0) return;
  const { spec } = table;
  const rows = toArrowRows(spec, workingSchema(spec, store.recipe.dimensions), writes.map(({ row, partition }) =>
    spec.partition === null ? row : { ...row, [PARTITION_COLUMN]: partition }));
  if (table.lance === null) {
    table.lance = await store.db.createTable(table.name, rows);
  } else {
    // A month holds its own ids; a week's ids are unique across the kept weeks.
    const on = spec.partition?.by === "month" ? [spec.key, PARTITION_COLUMN] : spec.key;
    await table.lance.mergeInsert(on).whenMatchedUpdateAll().whenNotMatchedInsertAll().execute(rows);
  }
  for (const { partition, previous } of writes) {
    markChanged(table, partition);
    if (previous !== undefined && previous !== partition) markChanged(table, previous);
  }
  await ensureIndexes(store, table);
}

export async function upsertVectorRows(
  store: VectorStore, request: UpsertVectorRowsRequest, now: Date,
): Promise<UpsertVectorRowsResult> {
  const table = await selectTable(store, request.table, request.month);
  const { spec } = table;
  const rows = checkRows(spec, store.recipe.dimensions, request.rows, "rows", store.config.max_rows_per_request);
  const ids = rows.map(row => row[spec.key] as string);
  const listed = new Set(ids);
  if (Object.keys(request.replaces).some(id => !listed.has(id))) refuseRequest("replaces: names a row not written");
  if (!await admitWrite(store, table, request.month, request.replace_stale)) {
    const refused = ids.map(id => ({ id, code: "STALE_MONTH" as const, revision: null }));
    return { version: VECTOR_CONTRACT_VERSION, written: [], refused };
  }
  const stored = await locateRows(table, ids, request.month);
  const kept = spec.partition?.by === "iso_week" ? new Set(keptWeeks(now, store.config.story_weeks)) : null;
  const written: UpsertVectorRowsResult["written"] = [];
  const refused: UpsertVectorRowsResult["refused"] = [];
  const writes: RowWrite[] = [];
  for (const row of rows) {
    const id = row[spec.key] as string;
    const prior = stored.get(id);
    const partition = partitionOf(spec, row, request.month);
    if (kept !== null && !kept.has(partition)) {
      refused.push({ id, code: "OUTSIDE_KEPT_WEEKS", revision: prior?.revision ?? null });
      continue;
    }
    let revision: string | null = null;
    if (spec.revision !== null) {
      revision = reviseText(store.recipeDigest, row[spec.revision.of] as string);
      if (prior !== undefined && prior.revision !== revision && request.replaces[id] !== prior.revision) {
        refused.push({ id, code: "REVISION_NOT_REPLACED", revision: prior.revision });
        continue;
      }
      row[spec.revision.column] = revision;
    }
    writes.push({ row, partition, previous: prior?.partition });
    written.push({ id, table: physicalTableName(table.name, partition), revision });
  }
  await writeRows(store, table, writes);
  store.written += writes.length;
  return { version: VECTOR_CONTRACT_VERSION, written, refused };
}
