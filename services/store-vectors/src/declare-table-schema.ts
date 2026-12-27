/** Which Arrow columns and which row checks does a declared table have at the recipe's dimensions? */
import type { DataType, Schema } from "apache-arrow";
import { z } from "zod";
import { MonthSchema, RowIdSchema } from "./declare-vector-contracts";
import { arrow } from "./load-arrow-library";
import type { ColumnSpec, TableSpec } from "./load-vector-config";
import { refuseRequest } from "./refuse-vector-request";

/** The working table of a partitioned table holds each row's week or month here; a saved file does not. */
export const PARTITION_COLUMN = "_partition";

export type Row = Record<string, unknown>;

export function vectorValueSchema(dimensions: number) {
  // Cosine distance is undefined for a zero vector.
  return z.array(z.number()).length(dimensions).refine(values => values.some(value => value !== 0), "a vector needs a direction");
}

function valueSchema(column: ColumnSpec, dimensions: number): z.ZodType {
  switch (column.type) {
    case "string": return z.string();
    case "integer": return z.int32();
    case "timestamp": return z.iso.datetime();
    case "date": return z.iso.date();
    case "month": return MonthSchema;
    case "json": return z.json();
    case "vector": return vectorValueSchema(dimensions);
    case "vector_list": return z.array(vectorValueSchema(dimensions));
  }
}

/** The rows a caller sends: every column but the revision the store computes. */
export function rowSchema(spec: TableSpec, dimensions: number): z.ZodType<Row> {
  return z.strictObject(Object.fromEntries(spec.columns
    .filter(column => column.name !== spec.revision?.column)
    .map(column => {
      const value = column.name === spec.key ? RowIdSchema : valueSchema(column, dimensions);
      return [column.name, column.nullable ? value.nullable().default(null) : value];
    })));
}

export function checkRows(spec: TableSpec, dimensions: number, rows: Row[], label: string, max: number): Row[] {
  if (rows.length > max) refuseRequest(`${label}: more than ${max} rows`);
  const parsed = z.array(rowSchema(spec, dimensions)).safeParse(rows);
  if (!parsed.success) {
    refuseRequest(parsed.error.issues.slice(0, 3).map(issue => `${label}.${issue.path.join(".")}: ${issue.message}`).join("; "));
  }
  if (new Set(parsed.data.map(row => row[spec.key])).size !== parsed.data.length) refuseRequest(`${label}: each id once`);
  return parsed.data;
}

function arrowType(type: ColumnSpec["type"], dimensions: number): DataType {
  const vector = () => new arrow.FixedSizeList(dimensions, new arrow.Field("item", new arrow.Float32(), true));
  switch (type) {
    case "integer": return new arrow.Int32();
    case "timestamp": return new arrow.TimestampMillisecond("UTC");
    case "vector": return vector();
    case "vector_list": return new arrow.List(new arrow.Field("item", vector(), true));
    default: return new arrow.Utf8();
  }
}

/** The columns a saved file holds. */
export function fileSchema(spec: TableSpec, dimensions: number): Schema {
  return new arrow.Schema(spec.columns.map(column =>
    new arrow.Field(column.name, arrowType(column.type, dimensions), column.nullable)));
}

export function workingSchema(spec: TableSpec, dimensions: number): Schema {
  const fields = fileSchema(spec, dimensions).fields;
  return new arrow.Schema(spec.partition === null
    ? fields
    : [...fields, new arrow.Field(PARTITION_COLUMN, new arrow.Utf8(), true)]);
}

export function sameColumns(found: Schema, expected: Schema): boolean {
  const describe = (schema: Schema) => JSON.stringify(schema.fields.map(field => [field.name, String(field.type), field.nullable]));
  return describe(found) === describe(expected);
}
