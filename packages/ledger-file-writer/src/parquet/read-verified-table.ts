/** What do the decoded Parquet columns and their row digest prove? */
import { DataType, tableFromIPC } from "apache-arrow";
import type { Field, Table } from "apache-arrow";
import { readMetadata, readParquet } from "parquet-wasm/esm";
import { digestRows } from "./row-digest";
import type { LogicalField, LogicalType } from "./row-digest";

type FileError = (message: string, cause?: unknown) => Error;

function normalize(value: unknown, failure: FileError): unknown {
  if (typeof value === "bigint") {
    const number = Number(value);
    if (!Number.isSafeInteger(number)) throw failure("Parquet integer exceeds the safe numeric range");
    return number;
  }
  if (Array.isArray(value)) return value.map(cell => normalize(cell, failure));
  if (typeof value !== "object" || value === null) return value;
  if ("toJSON" in value && typeof value.toJSON === "function") return normalize(value.toJSON(), failure);
  return Object.fromEntries(Object.entries(value).map(([key, cell]) => [key, normalize(cell, failure)]));
}

function fieldMismatch(field: Field, expected: LogicalType): string | undefined {
  const type = field.type;
  if (field.nullable !== expected.nullable) return `Arrow nullability differs at ${field.name}`;
  if (expected.kind === "struct" && DataType.isStruct(type) && expected.fields !== undefined) {
    return parquetFieldMismatch(type.children, expected.fields);
  } else if (expected.kind === "list" && DataType.isList(type) && expected.itemType !== undefined) {
    return fieldMismatch(type.children[0]!, { ...expected.itemType, nullable: expected.itemNullable ?? false });
  } else if (!(expected.kind === "scalar" && (
    (expected.scalar === "string" && DataType.isUtf8(type))
    || (expected.scalar === "int64" && DataType.isInt(type) && type.bitWidth === 64 && type.isSigned)
    || (expected.scalar === "float64" && DataType.isFloat(type) && type.precision === 2)
    || (expected.scalar === "bool" && DataType.isBool(type))
  ))) return `Arrow type differs at ${field.name}`;
  return undefined;
}

function historicalFieldMismatch(field: Field, expected: LogicalType): string | undefined {
  const exact = fieldMismatch(field, expected);
  if (exact === undefined || field.nullable !== expected.nullable) return exact;
  if (expected.kind === "struct" && DataType.isStruct(field.type) && expected.fields !== undefined) {
    const actual = field.type.children;
    const actualByName = new Map(actual.map(child => [child.name, child]));
    const expectedNames = expected.fields
      .filter(child => actualByName.has(child.name))
      .map(child => child.name);
    if (actual.map(child => child.name).join("\0") !== expectedNames.join("\0")) {
      return `Arrow historical struct fields differ at ${field.name}`;
    }
    for (const child of expected.fields) {
      const stored = actualByName.get(child.name);
      if (stored === undefined) {
        if (!child.nullable) return `Arrow historical struct omits required field ${field.name}.${child.name}`;
        continue;
      }
      if (stored.nullable !== child.nullable) {
        return `Arrow historical struct nullability differs at ${field.name}.${child.name}`;
      }
      const mismatch = historicalFieldMismatch(stored, child.type);
      if (mismatch !== undefined) return mismatch;
    }
    return undefined;
  }
  if (expected.kind === "list" && DataType.isList(field.type) && expected.itemType !== undefined) {
    const stored = field.type.children[0];
    if (stored === undefined || stored.nullable !== (expected.itemNullable ?? false)) {
      return `Arrow historical list item nullability differs at ${field.name}`;
    }
    return historicalFieldMismatch(stored, {
      ...expected.itemType,
      nullable: expected.itemNullable ?? false,
    });
  }
  return exact;
}

export function parquetFieldMismatch(fields: readonly Field[], expected: readonly LogicalField[]): string | undefined {
  if (fields.length !== expected.length || new Set(fields.map(field => field.name)).size !== fields.length) {
    return "Arrow columns differ from the declared row schema";
  }
  for (const column of expected) {
    const field = fields.find(candidate => candidate.name === column.name);
    if (field === undefined) return `Arrow column is missing ${column.name}`;
    const mismatch = fieldMismatch(field, column.type);
    if (mismatch !== undefined) return mismatch;
  }
  return undefined;
}

export function parquetHistoricalFieldMismatch(field: Field, expected: LogicalType): string | undefined {
  return historicalFieldMismatch(field, expected);
}

export function checkParquetFields(fields: readonly Field[], expected: readonly LogicalField[], failure: FileError): void {
  const mismatch = parquetFieldMismatch(fields, expected);
  if (mismatch !== undefined) throw failure(mismatch);
}

function storedFields(fields: readonly Field[], failure: FileError): LogicalField[] {
  if (new Set(fields.map(field => field.name)).size !== fields.length) throw failure("Arrow columns repeat a name");
  return fields.map(field => {
    const arrow = field.type;
    let type: LogicalType;
    if (DataType.isStruct(arrow)) {
      type = { kind: "struct", nullable: field.nullable, fields: storedFields(arrow.children, failure) };
    } else if (DataType.isList(arrow) && arrow.children.length === 1) {
      const item = storedFields(arrow.children, failure)[0]!;
      type = { kind: "list", nullable: field.nullable, itemType: item.type, itemNullable: item.nullable };
    } else {
      const scalar = DataType.isUtf8(arrow) ? "string"
        : DataType.isInt(arrow) ? "int64"
        : DataType.isFloat(arrow) ? "float64"
        : DataType.isBool(arrow) ? "bool" : null;
      if (scalar === null) throw failure(`Arrow column has an unsupported stored type at ${field.name}`);
      type = { kind: "scalar", scalar, nullable: field.nullable };
    }
    return { name: field.name, nullable: field.nullable, type };
  });
}

function parseContainer<T>(read: () => T, failure: FileError): T {
  try { return read(); }
  catch (error) {
    if (error instanceof Error && (error.message.startsWith("Parquet error:") || error.message.startsWith("EOF:"))) {
      throw failure("Parquet container is malformed", error);
    }
    throw error;
  }
}

export function readParquetFooter(bytes: Uint8Array, required: readonly string[], optional: readonly string[], failure: FileError) {
  const metadata = parseContainer(() => readMetadata(bytes), failure);
  const footer = metadata.fileMetadata();
  try {
    const values = footer.keyValueMetadata();
    const permitted = new Set([...required, "ARROW:schema"]);
    for (const [key, value] of values) {
      if (typeof key !== "string" || typeof value !== "string" || !permitted.has(key)) {
        throw failure("footer contains an undeclared key or value");
      }
    }
    for (const key of required) {
      if (!optional.includes(key) && !values.has(key)) throw failure(`footer is missing ${key}`);
    }
    return values;
  } finally { footer.free(); metadata.free(); }
}

export function readVerifiedParquetRows(bytes: Uint8Array, expectedDigest: string, failure: FileError) {
  return verifyParquetRows(decodeParquetTable(bytes, failure), expectedDigest, failure);
}

/** The whole file, or only the named row group of it. */
export function decodeParquetTable(bytes: Uint8Array, failure: FileError, rowGroup: number | null = null): Table {
  const options = rowGroup === null ? null : { rowGroups: [rowGroup] };
  return tableFromIPC(parseContainer(() => readParquet(bytes, options), failure).intoIPCStream());
}

export function verifyParquetRows(table: Table, expectedDigest: string, failure: FileError) {
  const columns = storedFields(table.schema.fields, failure);
  const records = decodeParquetRows(table, failure);
  let digest: string;
  try { digest = digestRows(records, columns); }
  catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw failure("stored values cannot reproduce their row digest", error);
  }
  if (digest !== expectedDigest) throw failure("row digest differs from its footer");
  return { fields: table.schema.fields, rows: records };
}

export function decodeParquetRows(table: Table, failure: FileError) {
  const records = table.toArray().map(value => {
    const row = normalize(value, failure);
    if (typeof row !== "object" || row === null || Array.isArray(row)) throw failure("row must be an object");
    return row as Record<string, unknown>;
  });
  return records;
}
