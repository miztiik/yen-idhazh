/** May a month's own file, which no entry names, stand as the month, and what does keeping it record? */
import { maintainLedgerPeriod } from "@idhazh/ledger-file-writer";
import { keepAdoptedDays } from "./adopt-day-holes";
import type { AdoptedFile } from "./adopt-packed-file";
import type { Stop } from "./declare-compaction-stop";
import { faultOfRefusal } from "./name-refusal-fault";
import { refusePeriod, type PeriodRefused } from "./refuse-period";
import type { DayTaking } from "./take-day";

export type OwnMonth = Readonly<{
  month: string;
  own: AdoptedFile;
  // The files of the days the month accounts for, oldest day first.
  sources: readonly string[];
  adopted: ReadonlyMap<string, AdoptedFile>;
  // Days no entry names and no file holds.
  gone: readonly string[];
  // Days recorded lost before, and the gone ones.
  lost: readonly string[];
  setAside: number;
}>;

/**
 * The file stands when it holds exactly the rows its day files hold, or when no day file is left to compare. A stop
 * refuses the month, and then nothing is recorded of it.
 */
export async function keepOwnMonthFile(taking: DayTaking, held: OwnMonth): Promise<Stop | null> {
  const { context, policy, door, declaration, record, changes, writer, stagingRoot, emit } = taking;
  const { month, own, sources, adopted, gone, lost, setAside } = held;
  const refuse = (refused: Omit<PeriodRefused, "step" | "period">): Stop =>
    refusePeriod(emit, policy.ledger, { step: "close-months", period: month, ...refused });
  // A ledger whose files may never be set aside keeps no file that no index names: a person restores the index.
  if (declaration.unreadable === "refuse") return refuse({ fault: "manual-action" });

  if (sources.length === 0) {
    record.put("monthly", { ...own.entry, set_aside: setAside });
  } else {
    const result = await maintainLedgerPeriod({
      root: context.repo_root, declaration, registry: door.registryEntry, settings: door.ledgerSettings,
      period: "monthly", covers: month, sources: { raw: [], compact: sources },
      maxRawFiles: policy.max_raw_files_per_period, writer, stagingRoot, existingTarget: "verify",
    });
    if (result.status === "refused") {
      changes.look([own.path, ...sources]);
      const fault = result.reason === "target-conflict" ? "manual-action" : faultOfRefusal(result.reason, null);
      return refuse({ fault, reason: result.reason });
    }
    if (result.status !== "verified") throw new Error(`${month} of ${declaration.ledger} was answered ${result.status} when its own file was verified`);
    changes.look(result.input_files.map(file => file.path));
    keepAdoptedDays(taking, adopted);
    for (const day of gone) changes.note({ note: "recorded-lost", subject: day });
    record.put("monthly", { ...own.entry, lost_days: [...lost], set_aside: setAside });
  }
  record.markIndex("monthly");
  changes.note({ note: "index-rebuilt", subject: month });
  for (const path of sources) changes.delete(path, taking.listing.sizeOf(path));
  return null;
}
