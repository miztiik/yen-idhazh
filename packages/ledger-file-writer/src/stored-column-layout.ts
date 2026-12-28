/** Does a decoded Parquet layout exactly match one declared ledger contract? */
import type { LogicalField, LogicalType } from "./parquet/row-digest";

function sameType(
  actual: LogicalType, expected: LogicalType, compareNullability = true,
): boolean {
  if (
    actual.kind !== expected.kind
    || (compareNullability && actual.nullable !== expected.nullable)
  ) return false;
  if (actual.kind === "scalar" || expected.kind === "scalar") {
    return actual.kind === "scalar" && expected.kind === "scalar"
      && actual.scalar === expected.scalar;
  }
  if (actual.kind === "list" || expected.kind === "list") {
    return actual.kind === "list" && expected.kind === "list"
      && (!compareNullability || actual.itemNullable === expected.itemNullable)
      && actual.itemType !== undefined && expected.itemType !== undefined
      && sameType(actual.itemType, expected.itemType, compareNullability);
  }
  if (actual.fields === undefined || expected.fields === undefined) return false;
  return sameFields(actual.fields, expected.fields);
}

function sameFields(actual: readonly LogicalField[], expected: readonly LogicalField[]): boolean {
  if (actual.length !== expected.length || new Set(actual.map(field => field.name)).size !== actual.length) {
    return false;
  }
  return expected.every(column => {
    const stored = actual.find(field => field.name === column.name);
    return stored !== undefined && stored.nullable === column.nullable && sameType(stored.type, column.type);
  });
}

export function storedColumnsMatch(
  actual: readonly LogicalField[], layouts: readonly (readonly LogicalField[])[],
): boolean {
  return layouts.some(layout => sameFields(actual, layout));
}

export function storedColumnTypesFit(
  actual: readonly LogicalField[], declared: readonly LogicalField[],
): boolean {
  if (new Set(actual.map(field => field.name)).size !== actual.length) return false;
  return actual.every(column => {
    const expected = declared.find(field => field.name === column.name);
    return expected !== undefined && sameType(column.type, expected.type, false);
  });
}
