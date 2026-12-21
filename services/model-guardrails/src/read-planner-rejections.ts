/** Which planted pages did the planner refuse, and for what recorded reason? */
import { RejectedArticleRowContract } from "@idhazh/common-contracts";
import { readPlannerDayFiles, readPlannerParquet, regularPlannerPath } from "@idhazh/ledger-file-writer";
import type { LedgerRegistration } from "@idhazh/ledger-file-writer";

export class PlannerEvidenceUnreadable extends Error {}

/**
 * Reads the planner's own sealed rejection files for the named UTC days only. A page is matched by the
 * hash of its address; the first row for an address wins. A day the planner never wrote is quiet.
 */
export async function readPlannerRejections(input: {
  plannerRoot: string;
  registration: LedgerRegistration;
  days: readonly string[];
  urlKeys: ReadonlySet<string>;
}): Promise<Map<string, string>> {
  const reasons = new Map<string, string>();
  for (const day of input.days) {
    const files = await readPlannerDayFiles(input.plannerRoot, input.registration, day);
    if (files.refused.length > 0) {
      throw new PlannerEvidenceUnreadable("The planner's rejection day holds a member that is not a ledger file");
    }
    for (const member of files.members) {
      const path = await regularPlannerPath(input.plannerRoot, member);
      const { rows } = await readPlannerParquet(path, "rejected-articles", RejectedArticleRowContract);
      for (const row of rows) {
        if (input.urlKeys.has(row.url_key) && !reasons.has(row.url_key)) reasons.set(row.url_key, row.reason_code);
      }
    }
  }
  return reasons;
}
