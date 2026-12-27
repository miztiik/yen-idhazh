/** How does the topic job read, search, write and checkpoint vectors through store-vectors? */
import {
  CheckpointVectorStoreResultSchema, DeleteVectorRowsResultSchema, OpenVectorStoreResultSchema,
  ReadVectorRowsResultSchema, SearchVectorRowsResultSchema, UpsertVectorRowsResultSchema,
  type CheckpointVectorStoreResult, type EncoderRecipe, type OpenVectorStoreResult, type RowFilter,
  type SearchVectorRowsResult, type UpsertVectorRowsResult,
} from "@idhazh/store-vectors/contracts";
import {
  CHECKPOINT_VECTOR_STORE_PATH, DELETE_VECTOR_ROWS_PATH, OPEN_VECTOR_STORE_PATH, READ_VECTOR_ROWS_PATH,
  SEARCH_VECTOR_ROWS_PATH, UPSERT_VECTOR_ROWS_PATH,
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
  read: (table: string, ids: readonly string[]) => Promise<Record<string, unknown>[]>;
  remove: (table: string, ids: readonly string[]) => Promise<void>;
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
    async read(table, ids) {
      const rows: Record<string, unknown>[] = [];
      for (const batch of inBatches(ids, batchRows)) {
        rows.push(...(await call(READ_VECTOR_ROWS_PATH, { table, ids: batch }, ReadVectorRowsResultSchema)).rows);
      }
      return rows;
    },
    async remove(table, ids) {
      for (const batch of inBatches(ids, batchRows)) {
        await call(DELETE_VECTOR_ROWS_PATH, { table, ids: batch }, DeleteVectorRowsResultSchema);
      }
    },
    checkpoint: () => call(CHECKPOINT_VECTOR_STORE_PATH, {}, CheckpointVectorStoreResultSchema),
  };
}
