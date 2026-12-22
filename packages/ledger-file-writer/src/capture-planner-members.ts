/** Which regular local files hold the members of one planner period, listed from its day folders? */
import type { LedgerRegistration } from "./ledger-types";
import { MaintenanceRefusal } from "./maintenance-refusal";
import { compactPeriodFile, readPlannerDayFiles, regularPlannerPath } from "./read-planner-day-files";
import { isMissingLedgerPath } from "./regular-ledger-path";

/** The raw files of each day and every compact file that could hold a day, found by name and kept by existence. */
export type CapturedMembers = Readonly<{ raw: Map<string, string[]>; compact: Set<string> }>;

export async function captureMembers(
  root: string,
  registration: LedgerRegistration,
  days: readonly string[],
): Promise<CapturedMembers> {
  const raw = new Map<string, string[]>();
  const compact = new Set<string>();
  const named = new Set<string>();
  for (const day of days) {
    const files = await readPlannerDayFiles(root, registration, day);
    const refused = files.refused[0];
    if (refused !== undefined) {
      throw new MaintenanceRefusal(refused.reason === "nonregular-member"
        ? "malformed-member" : "unsupported-member");
    }
    raw.set(day, files.members);
    for (const period of ["yearly", "monthly", "daily"] as const) {
      const covers = period === "yearly" ? day.slice(0, 4)
        : period === "monthly" ? day.slice(0, 7) : day;
      const parquet = compactPeriodFile(registration, period, covers);
      for (const path of [parquet, parquet.replace(/\.parquet$/, ".json")]) {
        if (named.has(path)) continue;
        named.add(path);
        try {
          await regularPlannerPath(root, path);
          compact.add(path);
        } catch (error) {
          if (isMissingLedgerPath(error)) continue;
          if (error instanceof Error && error.name === "PlannerLedgerFileError") {
            throw new MaintenanceRefusal("malformed-member", path);
          }
          throw error;
        }
      }
    }
  }
  return { raw, compact };
}
