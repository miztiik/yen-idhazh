/** Which rows leave the hot tables when their anchors are filed in a month? */
import { admitWrite } from "./admit-month-write";
import { inList } from "./build-row-filter";
import { checkRows } from "./declare-table-schema";
import {
  VECTOR_CONTRACT_VERSION, type RetireVectorRowsRequest, type RetireVectorRowsResult,
} from "./declare-vector-contracts";
import { markChanged, selectTable, staleParts, type VectorStore } from "./open-vector-store";
import { writeRows } from "./upsert-vector-rows";

export async function retireVectorRows(store: VectorStore, request: RetireVectorRowsRequest): Promise<RetireVectorRowsResult> {
  const { into, remove_from } = store.config.retire;
  const table = await selectTable(store, into, request.month);
  const anchors = checkRows(table.spec, store.recipe.dimensions, request.anchors, "anchors", store.config.max_rows_per_request);
  // Rows leave the hot tables only once their anchors are filed.
  if (!await admitWrite(store, table, request.month, request.replace_stale)) {
    return { version: VECTOR_CONTRACT_VERSION, retired: 0, removed: [], stale: staleParts(table, request.month) };
  }
  await writeRows(store, table, anchors.map(row => ({ row, partition: request.month })));
  const ids = anchors.map(row => row[table.spec.key] as string);
  const removed: RetireVectorRowsResult["removed"] = [];
  for (const { table: name, column } of remove_from) {
    const source = store.tables.get(name)!;
    if (source.lance === null) continue;
    const predicate = inList(column, ids);
    const rows = await source.lance.countRows(predicate);
    if (rows > 0) {
      await source.lance.delete(predicate);
      markChanged(source, "");
    }
    removed.push({ table: name, rows });
  }
  store.retired += anchors.length;
  return { version: VECTOR_CONTRACT_VERSION, retired: anchors.length, removed, stale: staleParts(table, request.month) };
}
