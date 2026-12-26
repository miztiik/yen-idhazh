/** Which physical columns does the writer derive for each named ledger row contract? */
import * as exported from "@idhazh/common-contracts";
import { z } from "zod";
import { appendIdentityColumns, describeObjectSchema } from "../src/index";
import type { LogicalType } from "../src/index";

type RowContract = { schemaVersion: string; schema: z.ZodType };

// The same canonical shape the Python binding derives from each Pydantic model.
function shapeOf(type: LogicalType): Record<string, unknown> {
  if (type.kind === "scalar") return { kind: "scalar", nullable: type.nullable, scalar: type.scalar };
  if (type.kind === "list") {
    return { kind: "list", nullable: type.nullable, itemNullable: type.itemNullable ?? false, itemType: shapeOf(type.itemType!) };
  }
  return {
    kind: "struct", nullable: type.nullable,
    fields: (type.fields ?? []).map(field => ({ name: field.name, nullable: field.nullable, type: shapeOf(field.type) })),
  };
}

const names = z.array(z.string()).parse(await Bun.stdin.json());
const report = Object.fromEntries(names.map(name => {
  const contract = (exported as Record<string, unknown>)[name] as RowContract | undefined;
  if (contract === undefined) throw new Error(`${name} is not exported by @idhazh/common-contracts`);
  const described = describeObjectSchema(contract.schema);
  const columns = appendIdentityColumns(described.fields);
  return [name, {
    schemaVersion: contract.schemaVersion,
    refusesUnknownKeys: described.root.additionalProperties === false,
    columns: columns.map(column => ({ name: column.name, nullable: column.nullable, type: shapeOf(column.type) })),
  }];
}));
process.stdout.write(`${JSON.stringify(report)}\n`);
