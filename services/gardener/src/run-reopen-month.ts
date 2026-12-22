/** What does one closed month end with once the raw files that landed after it closed are settled into it? */
import type { Stop } from "./declare-compaction-stop";
import type { FileListing } from "./list-task-files";
import { mapReopenedMonth } from "./map-reopened-month";
import { LEDGER_FILE_FORMATS, compactPathOf, dailyMonthFolderOf } from "./name-ledger-folders";
import { namePeriodPaths } from "./name-period-paths";
import { rawDayFolderOf } from "./name-raw-day-folder";
import { packPeriod } from "./pack-period";
import { compactFile } from "./read-named-trees";
import { refusePeriod, type PeriodRefused } from "./refuse-period";
import type { DayTaking } from "./take-day";
import { takeLateRawDays } from "./take-late-raw-days";

export type ReopenDone = Readonly<{ stops: readonly Stop[]; listing: FileListing }>;

/**
 * The month's raw folder is named first, so every late day of the month is taken, not only the ones the day step
 * named, and the month is written once. A re-open that cannot be finished keeps every file. A download past the
 * budget throws before anything is decided.
 */
export async function reopenMonth(taking: DayTaking, month: string): Promise<ReopenDone> {
  const { context, policy, folders, door, declaration, record, changes, writer, stagingRoot, emit } = taking;
  const repoRoot = context.repo_root;
  const listing = await namePeriodPaths({
    listing: taking.listing, folders, record, emit, months: [month],
    paths: [dailyMonthFolderOf(folders, month), ...LEDGER_FILE_FORMATS.map(format => compactPathOf(folders, "monthly", month, format))],
  });
  const refuse = (refused: Omit<PeriodRefused, "step" | "period">): ReopenDone => (
    { stops: [refusePeriod(emit, policy.ledger, { step: "reopen-months", period: month, ...refused })], listing }
  );

  const entry = record.entry("monthly", month);
  if (entry === undefined) throw new Error(`${month} is re-opened though the monthly index does not name it`);
  const own = compactFile(listing, folders, "monthly", month);
  // Rebuilt from the late files alone the month would hold only the days that ran again, so a person restores the file.
  if (own === null && entry.state === "packed") return refuse({ fault: "packed-file-unreadable", ledgerFault: "file-missing" });
  const lateDays = record.rawDays.filter(day => day.startsWith(`${month}-`));
  await listing.fetchWithinBudget(lateDays.map(day => rawDayFolderOf(folders, day)), { beside: own === null ? [] : [own] });
  const late = await takeLateRawDays({ ...taking, listing }, lateDays);
  if (late === null) return refuse({ fault: "manual-action" });
  const raw = late.flatMap(each => each.asked);
  // Each day's cap is already applied, so the writer is allowed every file asked for.
  const pack = await packPeriod({
    repoRoot, door, declaration, period: "monthly", covers: month, raw, existing: own, writer, stagingRoot,
    maxRawFiles: raw.length,
  });
  if (pack.status === "refused") {
    changes.look([...pack.read, ...(own === null ? [] : [own])]);
    return refuse({ fault: pack.fault, reason: pack.reason });
  }
  const stops = await mapReopenedMonth({
    repoRoot, listing, folders, record, changes, month, entry, late, unreadable: pack.unreadable, result: pack.result,
  });
  return { stops, listing };
}
