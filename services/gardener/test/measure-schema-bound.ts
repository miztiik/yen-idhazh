/** What is the most bytes one JSON document of a schema can take, read from the bounds the schema itself declares? */

type Schema = Readonly<{
  type?: string | readonly string[];
  properties?: Readonly<Record<string, Schema>>;
  additionalProperties?: boolean | Schema;
  items?: Schema;
  maxItems?: number;
  maxLength?: number;
  pattern?: string;
  minimum?: number;
  maximum?: number;
  enum?: readonly unknown[];
  const?: unknown;
  anyOf?: readonly Schema[];
  oneOf?: readonly Schema[];
  $ref?: string;
  $defs?: Readonly<Record<string, Schema>>;
}>;

// A character a free string holds takes at most six bytes once JSON escapes it. A string a pattern constrains is one
// the reply's own contracts spell with letters, digits and a few marks that JSON writes as they are.
const ESCAPED_CHARACTER_BYTES = 6;
const QUOTES = 2;

function ofType(schema: Schema, type: string, root: Schema): number {
  switch (type) {
    case "null":
      return "null".length;
    case "boolean":
      return "false".length;
    case "integer":
    case "number": {
      const widest = Math.max(String(schema.minimum ?? 0).length, String(schema.maximum ?? Number.MAX_SAFE_INTEGER).length);
      return widest;
    }
    case "string": {
      if (schema.maxLength === undefined) return Number.POSITIVE_INFINITY;
      return schema.maxLength * (schema.pattern === undefined ? ESCAPED_CHARACTER_BYTES : 1) + QUOTES;
    }
    case "array": {
      if (schema.items === undefined || schema.maxItems === undefined) return Number.POSITIVE_INFINITY;
      return 2 + schema.maxItems * measure(schema.items, root) + Math.max(schema.maxItems - 1, 0);
    }
    case "object": {
      if (schema.additionalProperties !== false && schema.additionalProperties !== undefined) return Number.POSITIVE_INFINITY;
      const properties = Object.entries(schema.properties ?? {});
      const members = properties.map(([name, value]) => JSON.stringify(name).length + ":".length + measure(value, root));
      return 2 + members.reduce((sum, bytes) => sum + bytes, 0) + Math.max(members.length - 1, 0);
    }
    default:
      throw new Error(`no bound is known for a schema of type ${type}`);
  }
}

function measure(schema: Schema, root: Schema): number {
  if (schema.$ref !== undefined) {
    const target = root.$defs?.[schema.$ref.replace("#/$defs/", "")];
    if (target === undefined) throw new Error(`the schema refers to ${schema.$ref}, which it does not define`);
    return measure(target, root);
  }
  if (schema.const !== undefined) return JSON.stringify(schema.const).length;
  if (schema.enum !== undefined) return Math.max(...schema.enum.map(value => JSON.stringify(value).length));
  const branches = schema.anyOf ?? schema.oneOf;
  if (branches !== undefined) return Math.max(...branches.map(branch => measure(branch, root)));
  const types = typeof schema.type === "string" ? [schema.type] : schema.type;
  if (types === undefined) throw new Error("a schema that names no type, no constant and no choice has no bound");
  return Math.max(...types.map(type => ofType(schema, type, root)));
}

/**
 * The largest a JSON document of this schema can be, in bytes, with every optional key present, every list at its
 * `maxItems` and every string at its `maxLength`. A list or a string with no bound is infinite, so a field nobody
 * bounded fails whatever test compares this to a limit, and a limit is held by the contract and not by an example.
 */
export function measureSchemaBound(jsonSchema: unknown): number {
  const root = jsonSchema as Schema;
  return measure(root, root);
}
