/** What does one UTC day end with when the day step takes it: a pack, a refusal or nothing at all? */
import type { WriterIdentity } from "@idhazh/common-contracts";
import { StoredLedgerFileRefused, type DoorLedgerDeclaration } from "@idhazh/ledger-file-writer";
import { adoptPackedFile, type AdoptedFile } from "./adopt-packed-file";
import { classifyError, faultOf } from "./classify-task-error";
import type { ChangeSet } from "./declare-change-set";
import type { Stop } from "./declare-compaction-stop";
import type { EmitGardenerEvent } from "./declare-gardener-event-sink";
import type { LedgerRecord } from "./declare-ledger-record";
import type { ServedCompactionPolicy } from "./declare-served-compaction-policy";
import type { TaskContext } from "./declare-task-context";
import { ManualActionError } from "./declare-task-errors";
import { gatherDayMembers } from "./gather-day-members";
import type { FileListing } from "./list-task-files";
import { mapPeriodResult } from "./map-period-result";
import type { LedgerFolders } from "./name-ledger-folders";
import { packPeriod } from "./pack-period";
import type { LedgerDoor } from "./read-ledger-door";
import { compactFile } from "./read-named-trees";
import { refusePeriod, type PeriodRefused } from "./refuse-period";

/** What every day of one step is taken with. The listing is the one the step named its days into. */
export type DayTaking = Readonly<{
  context: TaskContext;
  policy: ServedCompactionPolicy;
  listing: FileListing;
  folders: LedgerFolders;
  door: LedgerDoor;
  declaration: DoorLedgerDeclaration<object>;
  record: LedgerRecord;
  changes: ChangeSet;
  writer: WriterIdentity;
  stagingRoot: string;
  emit: EmitGardenerEvent;
}>;

/**
 * Null when the day is taken whole; a stop at the ceiling when its oldest raw files are packed and the rest wait; a
 * stop with a fault when it is refused, and then nothing is decided for it. A `hole` is a day the history skips.
 */
export async function takeDay(taking: DayTaking, day: string, hole: boolean): Promise<Stop | null> {
  const { context, policy, listing, folders, door, declaration, record, changes, writer, stagingRoot, emit } = taking;
  const repoRoot = context.repo_root;
  const refuse = (refused: Omit<PeriodRefused, "step" | "period">): Stop =>
    refusePeriod(emit, policy.ledger, { step: "pack-days", period: day, ...refused });

  const members = await gatherDayMembers({
    repoRoot, listing, folders, prefix: door.registryEntry.prefix, day, unreadable: declaration.unreadable,
  });
  if (members.status === "refused") return refuse({ fault: "manual-action" });

  // A packed day names its file; any other day adopts one that sits there unnamed.
  const entry = record.entry("daily", day);
  let adopted: AdoptedFile | null = null;
  let existing: string | null;
  if (entry?.state === "packed") {
    existing = compactFile(listing, folders, "daily", day);
    if (existing === null) return refuse({ fault: "packed-file-unreadable", ledgerFault: "file-missing" });
  } else {
    try {
      adopted = await adoptPackedFile({ repoRoot, listing, folders, door, declaration, period: "daily", covers: day });
    } catch (error) {
      if (!(error instanceof StoredLedgerFileRefused) && !(error instanceof ManualActionError)) throw error;
      return refuse({ fault: faultOf(classifyError(error)), failure: error });
    }
    existing = adopted?.path ?? null;
  }

  const pack = await packPeriod({
    repoRoot, door, declaration, period: "daily", covers: day, raw: members.candidates, existing, writer, stagingRoot,
    maxRawFiles: policy.max_raw_files_per_period,
  });
  if (pack.status === "refused") {
    changes.look([...pack.read, ...(existing === null ? [] : [existing])]);
    return refuse({ fault: pack.fault, reason: pack.reason });
  }
  return mapPeriodResult({
    repoRoot, listing, folders, record, changes, day, hole, entry, adopted,
    unreadable: [...members.strays, ...pack.unreadable], result: pack.result, carried: pack.carried,
  });
}
