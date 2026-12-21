/** What are one Parquet table's stored columns and cells, with every number proven safe to read back exactly? */
import { DataType } from "apache-arrow";
import type { Field, Table, Vector } from "apache-arrow";
import type { LogicalField, LogicalType } from "./row-digest";

/** A table this reader will not decode: a number the digest cannot reproduce, or a column it cannot type. */
export class StoredColumnsRefused extends Error {
  override readonly name = "StoredColumnsRefused";
  constructor(readonly reason: "unsafe-number" | "container-malformed") {
    super(reason);
  }
}

export type StoredColumns = Readonly<{
  fields: readonly LogicalField[];
  rows: Record<string, unknown>[];
}>;

function logicalFields(fields: readonly Field[]): LogicalField[] {
  if (new Set(fields.map(field => field.name)).size !== fields.length) {
    throw new StoredColumnsRefused("container-malformed");
  }
  return fields.map(field => {
    const arrow = field.type;
    let type: LogicalType;
    if (DataType.isStruct(arrow)) {
      type = { kind: "struct", nullable: field.nullable, fields: logicalFields(arrow.children) };
    } else if (DataType.isList(arrow) && arrow.children.length === 1) {
      const item = logicalFields(arrow.children)[0]!;
      type = { kind: "list", nullable: field.nullable, itemType: item.type, itemNullable: item.nullable };
    } else {
      const scalar = DataType.isUtf8(arrow) ? "string"
        : DataType.isInt(arrow) ? "int64"
        : DataType.isFloat(arrow) ? "float64"
        : DataType.isBool(arrow) ? "bool" : null;
      if (scalar === null) throw new StoredColumnsRefused("container-malformed");
      type = { kind: "scalar", scalar, nullable: field.nullable };
    }
    return { name: field.name, nullable: field.nullable, type };
  });
}

function safeNumber(value: number | bigint): number {
  const number = Number(value);
  if (!Number.isFinite(number) || (typeof value === "bigint" && !Number.isSafeInteger(number))) {
    throw new StoredColumnsRefused("unsafe-number");
  }
  return number;
}

function nested(value: unknown): unknown {
  if (typeof value === "bigint" || typeof value === "number") return safeNumber(value);
  if (Array.isArray(value)) return value.map(nested);
  if (typeof value !== "object" || value === null) return value;
  if ("toJSON" in value && typeof value.toJSON === "function") return nested(value.toJSON());
  return Object.fromEntries(Object.entries(value).map(([key, cell]) => [key, nested(cell)]));
}

function columnCells(vector: Vector, type: LogicalType): unknown[] {
  const cells = new Array<unknown>(vector.length);
  const numeric = type.kind === "scalar" && (type.scalar === "int64" || type.scalar === "float64");
  for (let index = 0; index < cells.length; index++) {
    const cell: unknown = vector.get(index);
    cells[index] = cell === null ? null : numeric ? safeNumber(cell as number | bigint)
      : type.kind === "scalar" ? cell : nested(cell);
  }
  return cells;
}

/** Read every column whole instead of through row proxies, refusing a number a digest could not reproduce. */
export function decodeStoredColumns(table: Table): StoredColumns {
  const fields = logicalFields(table.schema.fields);
  const columns = fields.map((field, index) => columnCells(table.getChildAt(index)!, field.type));
  const rows = new Array<Record<string, unknown>>(table.numRows);
  for (let row = 0; row < rows.length; row++) {
    const cells: Record<string, unknown> = {};
    for (let column = 0; column < fields.length; column++) cells[fields[column]!.name] = columns[column]![row];
    rows[row] = cells;
  }
  return { fields, rows };
}
