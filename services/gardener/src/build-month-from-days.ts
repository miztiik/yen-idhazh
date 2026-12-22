/** How is one month with no file of its own built from its day files, and which days does it record lost? */
import type { Stop } from "./declare-compaction-stop";
import { keepAdoptedDays } from "./adopt-day-holes";
import type { AdoptedFile } from "./adopt-packed-file";
import { mapCoarsePeriodResult } from "./map-coarse-period-result";
import { faultOfRefusal } from "./name-refusal-fault";
import { packPeriodFromParts } from "./pack-period-from-parts";
import { refusePeriod, type PeriodRefused } from "./refuse-period";
import { setAsideMember } from "./set-aside-member";
import type { DayTaking } from "./take-day";
import { uniteStamps } from "./unite-period-stamps";

export type MonthDays = Readonly<{
  month: string;
  // The file of each day that has one, oldest day first.
  files: ReadonlyMap<string, string>;
  adopted: ReadonlyMap<string, AdoptedFile>;
  // Days no entry names and no file holds.
  gone: readonly string[];
  // Days whose entry names a file the tree lacks.
  absent: readonly string[];
  // Days recorded lost before.
  lost: readonly string[];
  setAside: number;
}>;

/** A stop refuses the month, and then nothing is recorded of it. */
export async function buildMonthFromDays(taking: DayTaking, days: MonthDays): Promise<Stop | null> {
  const { context, policy, listing, folders, door, declaration, record, changes, writer, stagingRoot, emit } = taking;
  const { month, files, adopted, gone, absent, lost, setAside } = days;
  const repoRoot = context.repo_root;
  const refuse = (refused: Omit<PeriodRefused, "step" | "period">): Stop =>
    refusePeriod(emit, policy.ledger, { step: "close-months", period: month, ...refused });
  // A ledger whose files may never be set aside closes no month with a day file its entry names and the tree lacks.
  if (absent.length > 0 && declaration.unreadable === "refuse") {
    return refuse({ fault: "packed-file-unreadable", ledgerFault: "file-missing" });
  }

  const pack = await packPeriodFromParts({
    repoRoot, door, declaration, period: "monthly", covers: month, parts: [...files.values()], writer, stagingRoot,
    maxRawFiles: policy.max_raw_files_per_period,
  });
  if (pack.status === "refused") {
    changes.look(pack.read);
    const fault = pack.unreadableKept ? "packed-file-unreadable" : faultOfRefusal(pack.reason, null);
    return refuse({ fault, reason: pack.reason });
  }
  const unreadable = [...files].filter(([, path]) => pack.unreadable.includes(path));
  keepAdoptedDays(taking, new Map([...adopted].filter(([, held]) => !pack.unreadable.includes(held.path))));
  for (const [day, path] of unreadable) {
    await setAsideMember({ repoRoot, folders, changes, path });
    changes.note({ note: "set-aside", subject: day });
  }
  const unreadableDays = unreadable.map(([day]) => day);
  for (const day of uniteStamps(gone, absent, unreadableDays)) changes.note({ note: "recorded-lost", subject: day });
  mapCoarsePeriodResult({
    listing, record, changes, period: "monthly", covers: month, result: pack.result,
    lostDays: uniteStamps(lost, gone, absent, unreadableDays), setAside: setAside + unreadable.length,
  });
  return null;
}
