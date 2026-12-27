/** Which committed settings and table declarations govern the vector store? */
import { join } from "node:path";
import { z } from "zod";
import { PositiveCountSchema } from "@idhazh/common-contracts";
import { ListenerAddressSchema } from "@idhazh/serve-pipeline-apis/settings";

export const VECTOR_CONFIG_VERSION = "2026-12-27" as const;
export const VECTOR_CONFIG_PATH = "config/store-vectors.json";

export const NameSchema = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/);

export const ColumnSchema = z.strictObject({
  name: NameSchema,
  type: z.enum(["string", "integer", "timestamp", "date", "month", "json", "vector", "vector_list"]),
  nullable: z.boolean().default(false),
});
export type ColumnSpec = z.infer<typeof ColumnSchema>;

export const TableSchema = z.strictObject({
  // Saved in the snapshot as <file>.tar, or <file>-<week or month>.tar.
  file: NameSchema,
  // iso_week splits by the row's own time; a month is named by each request.
  partition: z.discriminatedUnion("by", [
    z.strictObject({ by: z.literal("iso_week"), column: NameSchema }),
    z.strictObject({ by: z.literal("month") }),
  ]).nullable().default(null),
  key: NameSchema,
  // The store computes this column; a changed one is refused unless the request names the one it replaces.
  revision: z.strictObject({ column: NameSchema, of: NameSchema }).nullable().default(null),
  full_text: NameSchema.nullable().default(null),
  columns: z.array(ColumnSchema).min(1).max(32),
});
export type TableSpec = z.infer<typeof TableSchema>;

export const VectorConfigSchema = z.strictObject({
  version: z.literal(VECTOR_CONFIG_VERSION),
  precision: z.literal("float32"),
  // How many ISO weeks of a weekly table are kept, the current one included.
  story_weeks: z.int().min(1).max(53),
  // Below this many rows every vector search reads every row.
  ann_index_above_rows: PositiveCountSchema,
  rrf_k: z.number().positive(),
  max_rows_per_request: PositiveCountSchema.max(100_000),
  max_search_limit: PositiveCountSchema.max(10_000),
  listener: ListenerAddressSchema,
  max_request_bytes: PositiveCountSchema.max(2 ** 28),
  body_read_timeout_ms: PositiveCountSchema.max(2 ** 31 - 1),
  tables: z.record(NameSchema, TableSchema),
  // Retiring rows into a monthly table removes them from the other tables by the listed column.
  retire: z.strictObject({
    into: NameSchema,
    remove_from: z.array(z.strictObject({ table: NameSchema, column: NameSchema })).max(8),
  }),
}).superRefine((config, context) => {
  const issue = (path: (string | number)[], message: string) => context.addIssue({ code: "custom", path, message });
  const files = new Set<string>();
  for (const [name, table] of Object.entries(config.tables)) {
    const columns = new Map(table.columns.map(column => [column.name, column]));
    const needs = (column: string, type: ColumnSpec["type"], path: string) => {
      const declared = columns.get(column);
      if (declared?.type !== type || declared.nullable) {
        issue(["tables", name, path], `names a column of type ${type} that is not nullable`);
      }
    };
    if (columns.size !== table.columns.length) issue(["tables", name, "columns"], "declares each column once");
    needs(table.key, "string", "key");
    if (table.partition?.by === "iso_week") needs(table.partition.column, "timestamp", "partition");
    if (table.revision !== null) {
      needs(table.revision.column, "string", "revision");
      needs(table.revision.of, "string", "revision");
      if ([table.key, table.revision.of].includes(table.revision.column)) {
        issue(["tables", name, "revision"], "the revision has its own column");
      }
    }
    if (table.full_text !== null && columns.get(table.full_text)?.type !== "string") {
      issue(["tables", name, "full_text"], "indexes a string column");
    }
    if (files.has(table.file)) issue(["tables", name, "file"], "each table has its own file");
    files.add(table.file);
  }
  if (config.tables[config.retire.into]?.partition?.by !== "month" || config.tables[config.retire.into]?.revision) {
    issue(["retire", "into"], "names a monthly table with no revision");
  }
  for (const [index, source] of config.retire.remove_from.entries()) {
    const table = config.tables[source.table];
    if (table === undefined || table.partition !== null
      || table.columns.find(column => column.name === source.column)?.type !== "string") {
      issue(["retire", "remove_from", index], "names a string column of a table with no partition");
    }
  }
}).meta({
  version: VECTOR_CONFIG_VERSION,
  readCompatibility: "current_only; the service and its settings change together",
  changelog: [{ version: VECTOR_CONFIG_VERSION, change: "Declare the vector store settings and tables." }],
});
export type VectorConfig = z.infer<typeof VectorConfigSchema>;

export async function loadVectorConfig(root: string): Promise<VectorConfig> {
  return VectorConfigSchema.parse(await Bun.file(join(root, VECTOR_CONFIG_PATH)).json());
}
