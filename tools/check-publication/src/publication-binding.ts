/** What copied publication fields and compatibility vocabularies bind to. */
import { ServerJobSchema } from "@idhazh/common-contracts";
import { hostCompatibilityBindings } from "./check-built-site";
import { PythonOwnedLedgerProjections } from "./python-owned-ledger-projections";

export const publicationGateBindings = {
  pythonOwnedLedgerProjections: PythonOwnedLedgerProjections,
  hostCompatibility: hostCompatibilityBindings,
  serverJobs: ServerJobSchema.options,
};

if (import.meta.main) {
  process.stdout.write(`${JSON.stringify(publicationGateBindings)}\n`);
}
