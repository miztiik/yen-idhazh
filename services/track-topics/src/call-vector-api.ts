/** How does the topic job read, search, write and checkpoint vectors through store-vectors? */
import {
  CheckpointVectorStoreResultSchema, DeleteVectorRowsResultSchema, OpenVectorStoreResultSchema,
  ReadVectorRowsResultSchema, RetireVectorRowsResultSchema, SearchVectorRowsResultSchema, UpsertVectorRowsResultSchema,
  type CheckpointVectorStoreResult, type EncoderRecipe, type OpenVectorStoreResult, type RowFilter,
  type SearchVectorRowsResult, type UpsertVectorRowsResult,
} from "@idhazh/store-vectors/contracts";
import {
  CHECKPOINT_VECTOR_STORE_PATH, DELETE_VECTOR_ROWS_PATH, OPEN_VECTOR_STORE_PATH, READ_VECTOR_ROWS_PATH,
  RETIRE_VECTOR_ROWS_PATH, SEARCH_VECTOR_ROWS_PATH, UPSERT_VECTOR_ROWS_PATH,
} from "@idhazh/store-vectors/paths";
import { inBatches, type StoreCall } from "./post-store-operation";

export type VectorSearch = {
  table: string;
  column?: string;
  vector?: readonly number[];
  text?: string;
  filter?: RowFilter[];
  limit: number;
};

export type VectorClient = {
  open: (directory: string, recipe: EncoderRecipe) => Promise<OpenVectorStoreResult>;
  /** A changed text replaces its stored revision; other refusals come back. */
  upsert: (table: string, key: string, rows: readonly object[]) => Promise<UpsertVectorRowsResult["refused"]>;
  search: (query: VectorSearch) => Promise<SearchVectorRowsResult["hits"]>;
  /** `month` names a month of a monthly table, loaded into the directory first when the snapshot carries it. */
  read: (table: string, ids: readonly string[], month?: string) => Promise<Record<string, unknown>[]>;
  remove: (table: string, ids: readonly string[]) => Promise<void>;
  /** Files anchors in the month and drops their hot rows; a month of another recipe changes only when replaced. */
  retire: (month: string, anchors: readonly object[], replaceStale: boolean) => Promise<{ stale: string[] }>;
  checkpoint: () => Promise<CheckpointVectorStoreResult>;
};

export function createVectorClient(call: StoreCall, batchRows: number): VectorClient {
  return {
    open: (directory, recipe) => call(OPEN_VECTOR_STORE_PATH, { directory, recipe }, OpenVectorStoreResultSchema),
    async upsert(table, key, rows) {
      const refused: UpsertVectorRowsResult["refused"] = [];
      for (const batch of inBatches(rows, batchRows)) {
        const first = await call(UPSERT_VECTOR_ROWS_PATH, { table, rows: batch }, UpsertVectorRowsResultSchema);
        const changed = first.refused.filter(row => row.code === "REVISION_NOT_REPLACED");
        refused.push(...first.refused.filter(row => row.code !== "REVISION_NOT_REPLACED"));
        if (changed.length === 0) continue;
        const ids = new Set(changed.map(row => row.id));
        const second = await call(UPSERT_VECTOR_ROWS_PATH, {
          table, rows: batch.filter(row => ids.has((row as Record<string, string>)[key]!)),
          replaces: Object.fromEntries(changed.map(row => [row.id, row.revision])),
        }, UpsertVectorRowsResultSchema);
        refused.push(...second.refused);
      }
      return refused;
    },
    async search(query) {
      const reply = await call(SEARCH_VECTOR_ROWS_PATH, query, SearchVectorRowsResultSchema);
      return reply.hits;
    },
    async read(table, ids, month) {
      const rows: Record<string, unknown>[] = [];
      for (const batch of inBatches(ids, batchRows)) {
        const request = month === undefined ? { table, ids: batch } : { table, ids: batch, month };
        rows.push(...(await call(READ_VECTOR_ROWS_PATH, request, ReadVectorRowsResultSchema)).rows);
      }
      return rows;
    },
    async remove(table, ids) {
      for (const batch of inBatches(ids, batchRows)) {
        await call(DELETE_VECTOR_ROWS_PATH, { table, ids: batch }, DeleteVectorRowsResultSchema);
      }
    },
    async retire(month, anchors, replaceStale) {
      const stale = new Set<string>();
      for (const batch of inBatches(anchors, batchRows)) {
        const reply = await call(RETIRE_VECTOR_ROWS_PATH,
          { month, anchors: batch, replace_stale: replaceStale }, RetireVectorRowsResultSchema);
        for (const name of reply.stale) stale.add(name);
      }
      return { stale: [...stale] };
    },
    checkpoint: () => call(CHECKPOINT_VECTOR_STORE_PATH, {}, CheckpointVectorStoreResultSchema),
  };
}
