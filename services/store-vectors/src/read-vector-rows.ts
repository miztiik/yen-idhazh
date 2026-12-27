/** Where is each id stored, and what does its row hold? */
import { allOf, inList, partitionIs } from "./build-row-filter";
import { fromStoredRow } from "./convert-vector-rows";
import { PARTITION_COLUMN, type Row } from "./declare-table-schema";
import {
  VECTOR_CONTRACT_VERSION, type ReadVectorRowsRequest, type ReadVectorRowsResult,
} from "./declare-vector-contracts";
import { selectTable, staleParts, type StoreTable, type VectorStore } from "./open-vector-store";
import { refuseRequest } from "./refuse-vector-request";

export type StoredPlace = { partition: string; revision: string | null };

function idPredicate(table: StoreTable, ids: readonly string[], month: string | null): string {
  return allOf([inList(table.spec.key, ids), month === null ? null : partitionIs(month)])!;
}

export function checkIds(ids: readonly string[], max: number): string[] {
  if (ids.length > max) refuseRequest(`ids: more than ${max}`);
  return [...new Set(ids)];
}

export async function locateRows(table: StoreTable, ids: readonly string[], month: string | null): Promise<Map<string, StoredPlace>> {
  if (table.lance === null || ids.length === 0) return new Map();
  const { key, revision, partition } = table.spec;
  const columns = [key, ...(revision ? [revision.column] : []), ...(partition ? [PARTITION_COLUMN] : [])];
  const rows = await table.lance.query().where(idPredicate(table, ids, month)).select(columns).toArray() as Row[];
  return new Map(rows.map(row => [row[key] as string, {
    partition: partition ? row[PARTITION_COLUMN] as string : "",
    revision: revision ? row[revision.column] as string : null,
  }]));
}

export async function readVectorRows(store: VectorStore, request: ReadVectorRowsRequest): Promise<ReadVectorRowsResult> {
  const table = await selectTable(store, request.table, request.month);
  const ids = checkIds(request.ids, store.config.max_rows_per_request);
  const stored = table.lance === null ? []
    : await table.lance.query().where(idPredicate(table, ids, request.month)).toArray() as Row[];
  const rows = new Map<string, Row>(stored.map(row => [row[table.spec.key] as string, fromStoredRow(table.spec, row)]));
  return {
    version: VECTOR_CONTRACT_VERSION,
    rows: ids.map(id => rows.get(id)).filter(row => row !== undefined),
    missing: ids.filter(id => !rows.has(id)),
    stale: staleParts(table, request.month),
  };
}
