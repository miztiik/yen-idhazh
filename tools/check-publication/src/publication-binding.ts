/** What copied publication fields and compatibility vocabularies bind to. */
import { ServerJobSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { hostCompatibilityBindings, SiteLimitsSchema } from "./check-built-site";
import { PythonOwnedLedgerProjections } from "./python-owned-ledger-projections";

export const publicationGateBindings = {
  pythonOwnedLedgerProjections: PythonOwnedLedgerProjections,
  hostCompatibility: hostCompatibilityBindings,
  serverJobs: ServerJobSchema.options,
  siteLimitsSchema: z.toJSONSchema(SiteLimitsSchema, { io: "input" }),
};

if (import.meta.main) {
  process.stdout.write(`${JSON.stringify(publicationGateBindings)}\n`);
}
