/** What may a caller ask the vector store, and what does it answer? */
import { z } from "zod";
import { CountSchema, PositiveCountSchema, RelPathSchema, Sha256Schema } from "@idhazh/common-contracts";
import { EncoderRecipeSchema } from "@idhazh/persist-state/contracts";
import { NameSchema } from "./load-vector-config";

export const VECTOR_CONTRACT_VERSION = "2026-12-27" as const;

const meta = (change: string, readCompatibility = "current_only; the workflow caller and the API change together") => ({
  version: VECTOR_CONTRACT_VERSION,
  readCompatibility,
  changelog: [{ version: VECTOR_CONTRACT_VERSION, change }],
});

/** The recipe a snapshot manifest records; vectors made under another one are never mixed in. */
export type EncoderRecipe = z.infer<typeof EncoderRecipeSchema>;

export const MonthSchema = z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/);
export const RowIdSchema = z.string().min(1).max(256).regex(/^[^\u0000-\u001f\u007f]+$/);
const TableRefShape = {
  table: NameSchema,
  // Named for a monthly table, and only for one.
  month: MonthSchema.nullable().default(null),
};
const RowsSchema = z.array(z.record(z.string(), z.unknown())).min(1);
const IdsSchema = z.array(RowIdSchema).min(1);
const version = z.literal(VECTOR_CONTRACT_VERSION);
// Weeks or months made under another recipe: not read, and kept until a write replaces them.
const StaleSchema = z.array(z.string());

export const OpenVectorStoreRequestSchema = z.strictObject({
  version,
  // A directory holding the snapshot files, relative to the checkout.
  directory: RelPathSchema,
  recipe: EncoderRecipeSchema,
}).meta(meta("Declare opening the store."));
export type OpenVectorStoreRequest = z.infer<typeof OpenVectorStoreRequestSchema>;

const TableRowsSchema = z.strictObject({ table: z.string(), rows: CountSchema });

export const OpenVectorStoreResultSchema = z.strictObject({
  version,
  tables: z.array(TableRowsSchema),
  // Built under another recipe, so not loaded; the caller embeds these again.
  stale: z.array(z.string()),
}).meta(meta("Declare opening the store."));
export type OpenVectorStoreResult = z.infer<typeof OpenVectorStoreResultSchema>;

export const UpsertVectorRowsRequestSchema = z.strictObject({
  version,
  ...TableRefShape,
  rows: RowsSchema,
  // By row id, the revision that row may replace.
  replaces: z.record(RowIdSchema, Sha256Schema).default({}),
  // Replaces a month made under another recipe; without it, such a month refuses the rows.
  replace_stale: z.boolean().default(false),
}).refine(request => !request.replace_stale || request.month !== null, {
  message: "only a month can be replaced", path: ["replace_stale"],
}).meta(meta("Declare writing rows."));
export type UpsertVectorRowsRequest = z.infer<typeof UpsertVectorRowsRequestSchema>;

export const UpsertVectorRowsResultSchema = z.strictObject({
  version,
  written: z.array(z.strictObject({ id: RowIdSchema, table: z.string(), revision: Sha256Schema.nullable() })),
  refused: z.array(z.strictObject({
    id: RowIdSchema,
    code: z.enum(["REVISION_NOT_REPLACED", "OUTSIDE_KEPT_WEEKS", "STALE_MONTH"]),
    // The revision the row holds now.
    revision: Sha256Schema.nullable(),
  })),
}).meta(meta("Declare writing rows."));
export type UpsertVectorRowsResult = z.infer<typeof UpsertVectorRowsResultSchema>;

export const RowFilterSchema = z.strictObject({
  column: NameSchema,
  op: z.enum(["in", "not_in", "at_least", "below"]),
  values: z.array(z.union([z.string().max(256), z.int()])).min(1),
}).refine(filter => filter.op === "in" || filter.op === "not_in" || filter.values.length === 1, {
  message: "a bound takes one value", path: ["values"],
});
export type RowFilter = z.infer<typeof RowFilterSchema>;

export const SearchVectorRowsRequestSchema = z.strictObject({
  version,
  ...TableRefShape,
  column: NameSchema.nullable().default(null),
  vector: z.array(z.number()).nullable().default(null),
  text: z.string().max(10_000).nullable().default(null),
  filter: z.array(RowFilterSchema).max(8).default([]),
  limit: PositiveCountSchema,
}).refine(request => (request.column === null) === (request.vector === null), {
  message: "a vector is searched in a named column", path: ["column"],
}).refine(request => request.vector !== null || request.text !== null, {
  message: "search by a vector, by words or both", path: ["vector"],
}).meta(meta("Declare searching rows."));
export type SearchVectorRowsRequest = z.infer<typeof SearchVectorRowsRequestSchema>;

export const SearchVectorRowsResultSchema = z.strictObject({
  version,
  hits: z.array(z.strictObject({
    id: RowIdSchema,
    rank: PositiveCountSchema,
    scores: z.strictObject({
      // Reciprocal rank fusion of both channels, when both were asked.
      fused: z.number().nullable(),
      // Cosine distance: 0 is the same direction.
      distance: z.number().nullable(),
      // BM25 over every row searched.
      text: z.number().nullable(),
    }),
  })),
  stale: StaleSchema,
}).meta(meta("Declare searching rows."));
export type SearchVectorRowsResult = z.infer<typeof SearchVectorRowsResultSchema>;

export const ReadVectorRowsRequestSchema = z.strictObject({ version, ...TableRefShape, ids: IdsSchema })
  .meta(meta("Declare reading rows."));
export type ReadVectorRowsRequest = z.infer<typeof ReadVectorRowsRequestSchema>;

export const ReadVectorRowsResultSchema = z.strictObject({
  version,
  rows: z.array(z.record(z.string(), z.unknown())),
  missing: z.array(RowIdSchema),
  stale: StaleSchema,
}).meta(meta("Declare reading rows."));
export type ReadVectorRowsResult = z.infer<typeof ReadVectorRowsResultSchema>;

export const DeleteVectorRowsRequestSchema = z.strictObject({ version, ...TableRefShape, ids: IdsSchema })
  .meta(meta("Declare deleting rows."));
export type DeleteVectorRowsRequest = z.infer<typeof DeleteVectorRowsRequestSchema>;

export const DeleteVectorRowsResultSchema = z.strictObject({ version, deleted: CountSchema, stale: StaleSchema })
  .meta(meta("Declare deleting rows."));
export type DeleteVectorRowsResult = z.infer<typeof DeleteVectorRowsResultSchema>;

export const RetireVectorRowsRequestSchema = z.strictObject({
  version,
  month: MonthSchema,
  anchors: RowsSchema,
  replace_stale: z.boolean().default(false),
}).meta(meta("Declare retiring rows into a month."));
export type RetireVectorRowsRequest = z.infer<typeof RetireVectorRowsRequestSchema>;

export const RetireVectorRowsResultSchema = z.strictObject({
  version,
  retired: CountSchema,
  removed: z.array(TableRowsSchema),
  stale: StaleSchema,
}).meta(meta("Declare retiring rows into a month."));
export type RetireVectorRowsResult = z.infer<typeof RetireVectorRowsResultSchema>;

export const CheckpointVectorStoreRequestSchema = z.strictObject({ version })
  .meta(meta("Declare the store checkpoint."));

export const CheckpointVectorStoreResultSchema = z.strictObject({
  version,
  // Every file of the tables this store holds, written now or unchanged.
  files: z.array(z.strictObject({ file: z.string(), table: z.string(), rows: CountSchema })),
  // Files deleted from the directory: weeks past retention, emptied tables and stale tables.
  removed: z.array(z.string()),
}).meta(meta("Declare the store checkpoint."));
export type CheckpointVectorStoreResult = z.infer<typeof CheckpointVectorStoreResultSchema>;

export const VectorRefusalCodeSchema = z.enum([
  "VECTOR_INVALID_REQUEST",
  "VECTOR_BODY_TOO_LARGE",
  "VECTOR_NOT_OPEN",
  "VECTOR_MONTH_NOT_LOADED",
  "VECTOR_STALE_MONTH",
  "VECTOR_SNAPSHOT_UNREADABLE",
  "VECTOR_OPERATION_FAILED",
  "VECTOR_STARTUP_FAILED",
]);
export type VectorRefusalCode = z.infer<typeof VectorRefusalCodeSchema>;

export const VectorRefusalSchema = z.strictObject({
  version,
  status: z.literal("refused"),
  code: VectorRefusalCodeSchema,
}).meta(meta("Declare safe refusals."));

export const VectorHealthSchema = z.strictObject({
  version,
  status: z.literal("ok"),
  precision: z.string(),
  story_weeks: PositiveCountSchema,
  open: z.boolean(),
}).meta(meta("Declare health."));

export const VectorReadySchema = z.strictObject({
  event: z.literal("vector_api_ready"),
  pid: z.int().positive(),
  port: z.int().positive().max(65535),
}).meta(meta("Declare the ready line of the listener.", "current_only; the job that starts the listener reads it"));
