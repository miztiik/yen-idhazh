/** Which rows does a delete remove? */
import { admitWrite } from "./admit-month-write";
import { allOf, inList, partitionIs } from "./build-row-filter";
import {
  VECTOR_CONTRACT_VERSION, type DeleteVectorRowsRequest, type DeleteVectorRowsResult,
} from "./declare-vector-contracts";
import { markChanged, selectTable, staleParts, type VectorStore } from "./open-vector-store";
import { checkIds, locateRows } from "./read-vector-rows";

export async function deleteVectorRows(store: VectorStore, request: DeleteVectorRowsRequest): Promise<DeleteVectorRowsResult> {
  const table = await selectTable(store, request.table, request.month);
  const ids = checkIds(request.ids, store.config.max_rows_per_request);
  // A stale month holds no loaded rows, so this only refuses a month the job has not loaded.
  await admitWrite(store, table, request.month);
  const stored = await locateRows(table, ids, request.month);
  if (stored.size > 0) {
    await table.lance!.delete(allOf([
      inList(table.spec.key, [...stored.keys()]),
      request.month === null ? null : partitionIs(request.month),
    ])!);
    for (const partition of new Set([...stored.values()].map(place => place.partition))) markChanged(table, partition);
  }
  return { version: VECTOR_CONTRACT_VERSION, deleted: stored.size, stale: staleParts(table, request.month) };
}
