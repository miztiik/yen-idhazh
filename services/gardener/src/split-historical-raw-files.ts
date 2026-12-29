/** Which of a planner ledger's raw files carry an older row version, which compaction leaves where they are? */
import { join } from "node:path";
import { PlannerLedgerNameSchema } from "@idhazh/common-contracts";
import { isHistoricalPlannerFile, type PlannerLedgerDeclaration } from "@idhazh/ledger-file-writer";

export async function splitHistoricalRawFiles(
  repoRoot: string, declaration: PlannerLedgerDeclaration<object>, paths: readonly string[],
): Promise<Readonly<{ current: readonly string[]; historical: readonly string[] }>> {
  const ledger = PlannerLedgerNameSchema.parse(declaration.ledger);
  const current: string[] = [];
  const historical: string[] = [];
  for (const path of paths) {
    const older = await isHistoricalPlannerFile(join(repoRoot, ...path.split("/")), ledger, declaration.contract);
    (older ? historical : current).push(path);
  }
  return { current, historical };
}
