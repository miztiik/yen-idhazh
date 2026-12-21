/** How does one chunk of stored rows become one Arrow RecordBatch, a row at a time? */
import { DataType, RecordBatch, Struct, makeBuilder, makeData } from "apache-arrow";
import type { Builder, Field, Schema } from "apache-arrow";

export type ChunkEncoder = {
  /** Adds one stored row; every declared column must be present, and null only where its field is nullable. */
  append(record: Readonly<Record<string, unknown>>): void;
  /** Returns the one batch holding every appended row. */
  finish(): RecordBatch;
};

function toArrowValue(value: unknown, field: Field, path: string): unknown {
  if (value === undefined) throw new TypeError(`${path} is missing`);
  if (value === null) return null;
  const type = field.type;
  if (DataType.isInt(type)) {
    if (typeof value !== "number" || !Number.isSafeInteger(value)) {
      throw new TypeError(`${path} must be a safe integer for the Arrow int64 column`);
    }
    return BigInt(value);
  }
  if (DataType.isList(type)) {
    const item = type.children[0];
    if (!Array.isArray(value) || item === undefined) throw new TypeError(`${path} is not a list`);
    return value.map((entry, index) => toArrowValue(entry, item, `${path}[${index}]`));
  }
  if (DataType.isStruct(type)) {
    if (typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${path} is not an object`);
    const record = value as Record<string, unknown>;
    return Object.fromEntries(type.children.map(child => [child.name, toArrowValue(record[child.name], child, `${path}.${child.name}`)]));
  }
  return value;
}

export function createChunkEncoder(schema: Schema): ChunkEncoder {
  const builders: Builder[] = schema.fields.map(field => makeBuilder({ type: field.type, nullValues: [null] }));
  let appended = 0;
  return {
    append(record) {
      for (const [index, field] of schema.fields.entries()) {
        builders[index]!.append(toArrowValue(record[field.name], field, field.name));
      }
      appended++;
    },
    finish() {
      const children = builders.map(builder => builder.finish().flush());
      return new RecordBatch(schema, makeData({ type: new Struct(schema.fields), length: appended, nullCount: 0, children }));
    },
  };
}
