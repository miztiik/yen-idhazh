/** How is one year with no file of its own built from its month files, and which days does it record lost? */
import { adoptPackedFile, isAdoptionRefusal, type AdoptedFile } from "./adopt-packed-file";
import { classifyError, faultOf } from "./classify-task-error";
import type { Stop } from "./declare-compaction-stop";
import { ManualActionError } from "./declare-task-errors";
import type { FileListing } from "./list-task-files";
import { mapCoarsePeriodResult } from "./map-coarse-period-result";
import { dailyMonthFolderOf } from "./name-ledger-folders";
import { namePeriodPaths, rawMonthFolderOf } from "./name-period-paths";
import { faultOfRefusal } from "./name-refusal-fault";
import { daysOfMonth } from "./name-utc-periods";
import { packPeriodFromParts } from "./pack-period-from-parts";
import { compactFile } from "./read-named-trees";
import { refusePeriod, type PeriodRefused } from "./refuse-period";
import { setAsideMember } from "./set-aside-member";
import type { DayTaking } from "./take-day";
import { uniteStamps } from "./unite-period-stamps";

// The stop that refuses the year, or null when it is packed, and the listing with the paths the build named.
export type YearPacked = Readonly<{ stop: Stop | null; listing: FileListing }>;

/** `months` are the months the year accounts for. A stop refuses the year, and then nothing is recorded of it. */
export async function buildYearFromMonths(taking: DayTaking, year: string, months: readonly string[]): Promise<YearPacked> {
  const { context, policy, folders, door, declaration, record, changes, writer, stagingRoot, emit } = taking;
  let { listing } = taking;
  const repoRoot = context.repo_root;
  const refuse = (refused: Omit<PeriodRefused, "step" | "period">): YearPacked => ({
    stop: refusePeriod(emit, policy.ledger, { step: "pack-years", period: year, ...refused }), listing,
  });

  // A month no entry names may still have its own file, which stands for it.
  const recovered = new Map<string, AdoptedFile>();
  try {
    for (const month of months) {
      if (record.entry("monthly", month) !== undefined) continue;
      const found = await adoptPackedFile({ repoRoot, listing, folders, door, declaration, period: "monthly", covers: month });
      if (found !== null) recovered.set(month, found);
    }
  } catch (error) {
    if (!isAdoptionRefusal(error)) throw error;
    return refuse({ fault: faultOf(classifyError(error)), failure: error });
  }
  const nowhere = months.filter(month => record.entry("monthly", month) === undefined && !recovered.has(month));
  if (nowhere.length > 0) {
    listing = await namePeriodPaths({
      listing, folders, record, emit, months: nowhere, paths: nowhere.map(month => dailyMonthFolderOf(folders, month)),
    });
    const indexedDays = [...record.entriesNow().daily.keys()];
    const left = nowhere.some(month => listing.filesUnder(dailyMonthFolderOf(folders, month)).length > 0
      || listing.filesUnder(rawMonthFolderOf(folders, month)).length > 0
      || indexedDays.some(day => day.startsWith(`${month}-`)));
    // The monthly index names none of those months and their days are still there, so a month never closed.
    if (left) {
      return refuse({ fault: "manual-action", ledgerFault: "day-missing", failure: new ManualActionError("the year contains a month that never closed") });
    }
  }
  const found = new Map<string, string>();
  const absent: string[] = [];
  for (const month of months) {
    if (record.entry("monthly", month)?.state !== "packed") continue;
    const path = compactFile(listing, folders, "monthly", month);
    if (path === null) absent.push(month);
    else found.set(month, path);
  }
  // A ledger whose files may never be set aside packs no year with a month file its entry names and the tree lacks.
  if (absent.length > 0 && declaration.unreadable === "refuse") {
    return refuse({ fault: "packed-file-unreadable", ledgerFault: "file-missing" });
  }
  for (const [month, adopted] of recovered) found.set(month, adopted.path);
  const parts = [...found].sort(([left], [right]) => (left < right ? -1 : 1));

  const pack = await packPeriodFromParts({
    repoRoot, door, declaration, period: "yearly", covers: year, parts: parts.map(([, path]) => path), writer, stagingRoot,
    maxRawFiles: policy.max_raw_files_per_period,
  });
  if (pack.status === "refused") {
    changes.look(pack.read);
    return refuse({ fault: faultOfRefusal(pack.reason, null), reason: pack.reason });
  }
  const unreadable = parts.filter(([, path]) => pack.unreadable.includes(path));
  for (const [month, path] of unreadable) {
    await setAsideMember({ repoRoot, folders, changes, path });
    changes.note({ note: "set-aside", subject: month });
  }
  const unreadableMonths = unreadable.map(([month]) => month);
  for (const month of uniteStamps(recovered.keys())) {
    if (!unreadableMonths.includes(month)) changes.note({ note: "index-rebuilt", subject: month });
  }
  const gone = uniteStamps(nowhere, absent, unreadableMonths);
  for (const month of gone) changes.note({ note: "recorded-lost", subject: month });
  const entries = months.flatMap(month => record.entry("monthly", month) ?? []);
  mapCoarsePeriodResult({
    listing, record, changes, period: "yearly", covers: year, result: pack.result,
    lostDays: uniteStamps(...entries.map(entry => entry.lost_days), ...gone.map(daysOfMonth)),
    setAside: entries.reduce((sum, entry) => sum + entry.set_aside, 0) + unreadable.length,
  });
  for (const month of months) record.forget("monthly", month);
  record.markIndex("monthly");
  return { stop: null, listing };
}
