/** How do checked rows become Arrow rows, and stored rows become JSON again? */
import { makeArrowTable } from "@lancedb/lancedb";
import type { Schema, Table } from "apache-arrow";
import type { Row } from "./declare-table-schema";
import type { ColumnSpec, TableSpec } from "./load-vector-config";

type ListValue = { toArray(): ArrayLike<number> };

function toStored(column: ColumnSpec, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (column.type === "timestamp") return new Date(value as string);
  if (column.type === "json") return JSON.stringify(value);
  return value;
}

export function toArrowRows(spec: TableSpec, schema: Schema, rows: Row[]): Table {
  const stored = new Set(spec.columns.map(column => column.name));
  return makeArrowTable(rows.map(row => ({
    ...Object.fromEntries(Object.entries(row).filter(([name]) => !stored.has(name))),
    ...Object.fromEntries(spec.columns.map(column => [column.name, toStored(column, row[column.name])])),
  })), { schema }) as unknown as Table;
}

function fromStored(column: ColumnSpec, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  switch (column.type) {
    case "integer": return Number(value);
    case "timestamp": return new Date(Number(value)).toISOString();
    case "json": return JSON.parse(value as string);
    case "vector": return Array.from((value as ListValue).toArray());
    case "vector_list": return Array.from((value as { toArray(): ListValue[] }).toArray(), item => Array.from(item.toArray()));
    default: return value;
  }
}

export function fromStoredRow(spec: TableSpec, stored: Row): Row {
  return Object.fromEntries(spec.columns.map(column => [column.name, fromStored(column, stored[column.name])]));
}
