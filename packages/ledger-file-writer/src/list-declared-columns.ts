/** Which top-level column names does one row contract declare? */
import { z } from "zod";

const declared = new WeakMap<z.ZodType, ReadonlySet<string>>();

export function listDeclaredColumns(schema: z.ZodType): ReadonlySet<string> {
  const cached = declared.get(schema);
  if (cached !== undefined) return cached;
  const root = z.toJSONSchema(schema) as { type?: unknown; properties?: unknown };
  if (root.type !== "object" || typeof root.properties !== "object" || root.properties === null) {
    throw new TypeError("a ledger row contract must declare a top-level object");
  }
  const names: ReadonlySet<string> = new Set(Object.keys(root.properties));
  declared.set(schema, names);
  return names;
}
