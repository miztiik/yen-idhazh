/** Which indexed UTC years does a wake expire, which of their files does it delete, and where does it stop short? */
import type { EmitGardenerEvent } from "./declare-gardener-event-sink";
import type { ChangeSet } from "./declare-change-set";
import type { Stop } from "./declare-compaction-stop";
import type { LedgerRecord } from "./declare-ledger-record";
import type { ServedCompactionPolicy } from "./declare-served-compaction-policy";
import { decideYearlyExpiry } from "./decide-yearly-expiry";
import type { FileListing } from "./list-task-files";
import { LEDGER_FILE_FORMATS, compactPathOf, type LedgerFolders } from "./name-ledger-folders";
import { refusePeriod } from "./refuse-period";

export type ExpiryStep = Readonly<{
  policy: ServedCompactionPolicy;
  // The wake's UTC day.
  today: string;
  // The first and last UTC month a person named for the run, or null on a scheduled wake.
  operatorRange: readonly [string, string] | null;
  listing: FileListing;
  folders: LedgerFolders;
  record: LedgerRecord;
  changes: ChangeSet;
  emit: EmitGardenerEvent;
}>;

// The listing now answers for the year files too, for the steps that run after.
export type ExpiryOutcome = Readonly<{ listing: FileListing; expiredYears: readonly string[]; stops: readonly Stop[] }>;

/**
 * The years chosen are said before anything is taken, empty when none is due. Each takes its year file in every format
 * it is written in and its entry in the yearly index, which keeps it as the newest expired year; no file is opened. A
 * range that would skip an older indexed year is refused at the oldest one and takes nothing.
 */
export async function runExpiryStep(step: ExpiryStep): Promise<ExpiryOutcome> {
  const { policy, today, operatorRange, folders, record, changes, emit } = step;
  const decision = decideYearlyExpiry({ policy, today, operatorRange, indexedYears: record.entriesNow().yearly.keys() });
  if (decision.kind === "keeps-every-year") return { listing: step.listing, expiredYears: [], stops: [] };
  if (decision.kind === "refused") {
    const refused = refusePeriod(emit, policy.ledger, {
      step: "expire-years", period: decision.stop.resume_from, fault: "range-starts-late",
    });
    return { listing: step.listing, expiredYears: [], stops: [refused] };
  }

  const filesOf = (year: string): string[] => LEDGER_FILE_FORMATS.map(format => compactPathOf(folders, "yearly", year, format));
  const listing = await step.listing.name(decision.years.flatMap(filesOf));
  emit("ExpiredYearsChosen", { severity: "info", ledger: policy.ledger, years: [...decision.years] });
  for (const year of decision.years) {
    for (const path of filesOf(year)) {
      if (listing.holds(path)) changes.delete(path, listing.sizeOf(path));
    }
    record.expire(year);
  }
  return { listing, expiredYears: decision.years, stops: decision.stop === null ? [] : [decision.stop] };
}
