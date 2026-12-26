/** What does each TypeScript ledger-row copy answer for the shared case table, its stamp and its JSON Schema? */
import { z } from "zod";
import * as exported from "../src/index";
import { SimilarityPairRowContract } from "../src/similarity-judge/pair-row";
import { SimilarityThresholdStoredRowContract } from "../src/similarity-judge/threshold-row";
import { LEDGER_ROW_CASES } from "./ledger-row-cases";

type RowContract = { schemaVersion: string; schema: z.ZodType };

const report = Object.fromEntries(Object.entries(LEDGER_ROW_CASES).map(([name, table]) => {
  const { schema, schemaVersion } = (exported as Record<string, unknown>)[name] as RowContract;
  return [name, {
    schemaVersion,
    meta: schema.meta(),
    jsonSchema: z.toJSONSchema(schema, { io: "input" }),
    cases: table.cases.map(({ name: caseName, row, accepted }) => (
      { name: caseName, row, accepted, typescript: schema.safeParse(row).success }
    )),
  }];
}));
for (const [name, contract] of Object.entries({
  SimilarityPairRowContract,
  SimilarityThresholdStoredRowContract,
})) {
  report[name] = {
    schemaVersion: contract.schemaVersion,
    meta: contract.schema.meta(),
    jsonSchema: z.toJSONSchema(contract.schema, { io: "input" }),
    cases: [],
  };
}
process.stdout.write(`${JSON.stringify(report)}\n`);
