/** Which SQL predicate do a request's ids, partition and column filters become? */
import { z } from "zod";
import { MonthSchema } from "./declare-vector-contracts";
import type { RowFilter } from "./declare-vector-contracts";
import { PARTITION_COLUMN } from "./declare-table-schema";
import type { ColumnSpec, TableSpec } from "./load-vector-config";
import { refuseRequest } from "./refuse-vector-request";

const quoteText = (value: string) => `'${value.replaceAll("'", "''")}'`;
const quoteColumn = (column: string) => `\`${column}\``;

export function inList(column: string, values: readonly string[]): string {
  return `${quoteColumn(column)} IN (${values.map(quoteText).join(", ")})`;
}

export function partitionIs(partition: string): string {
  return `${quoteColumn(PARTITION_COLUMN)} = ${quoteText(partition)}`;
}

export function allOf(predicates: readonly (string | null)[]): string | null {
  const present = predicates.filter(predicate => predicate !== null);
  return present.length === 0 ? null : present.map(predicate => `(${predicate})`).join(" AND ");
}

const FILTER_VALUES: Partial<Record<ColumnSpec["type"], z.ZodType<string | number>>> = {
  string: z.string(),
  integer: z.int32(),
  timestamp: z.iso.datetime(),
  date: z.iso.date(),
  month: MonthSchema,
};

export function filterPredicate(spec: TableSpec, filter: RowFilter): string {
  const column = spec.columns.find(declared => declared.name === filter.column);
  const schema = column === undefined ? undefined : FILTER_VALUES[column.type];
  if (column === undefined || schema === undefined) refuseRequest("filter.column: not a column that can be filtered");
  const literals = filter.values.map(value => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) refuseRequest(`filter.values: not a ${column.type}`);
    if (typeof parsed.data === "number") return String(parsed.data);
    return column.type === "timestamp" ? `CAST(${quoteText(parsed.data)} AS TIMESTAMP)` : quoteText(parsed.data);
  });
  const name = quoteColumn(column.name);
  switch (filter.op) {
    case "in": return `${name} IN (${literals.join(", ")})`;
    case "not_in": return `${name} NOT IN (${literals.join(", ")})`;
    case "at_least": return `${name} >= ${literals[0]}`;
    case "below": return `${name} < ${literals[0]}`;
  }
}
