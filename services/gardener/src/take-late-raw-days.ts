/** Which raw files does each late day of a closed month give its re-open, which are strays and which wait? */
import { join } from "node:path";
import { StoredLedgerFileRefused, inspectStoredLedgerFile, newestStampOf } from "@idhazh/ledger-file-writer";
import { gatherDayMembers } from "./gather-day-members";
import { STATE_DIRNAME } from "./name-ledger-folders";
import type { DayTaking } from "./take-day";

// `asked` are what a pack is asked for: the oldest files whose footer reads, at most the cap of one period, and every
// file whose footer does not, for the pack to judge. `carried` says files past the cap wait for a later wake.
export type LateDay = Readonly<{ day: string; strays: readonly string[]; asked: readonly string[]; carried: boolean }>;

type Aged = Readonly<{ path: string; writtenAtMs: number; fileId: string }>;

// The ledger writer's order for a day's raw files: the instant each was written, then its own identifier.
const oldestFirst = (left: Aged, right: Aged): number =>
  left.writtenAtMs - right.writtenAtMs || (left.fileId < right.fileId ? -1 : left.fileId > right.fileId ? 1 : 0);

/** Null when a day folder holds what only a person can settle, so nothing of the month is decided. */
export async function takeLateRawDays(taking: DayTaking, days: readonly string[]): Promise<readonly LateDay[] | null> {
  const { context, policy, listing, folders, door, declaration } = taking;
  const repoRoot = context.repo_root;
  const registration = door.registryEntry;
  const maxSchemaVersion = newestStampOf(declaration.admission);
  const late: LateDay[] = [];
  for (const day of days) {
    const members = await gatherDayMembers({
      repoRoot, listing, folders, prefix: registration.prefix, day, unreadable: declaration.unreadable,
    });
    if (members.status === "refused") return null;
    const readable: Aged[] = [];
    const unread: string[] = [];
    for (const path of members.candidates) {
      try {
        const { envelope } = await inspectStoredLedgerFile({
          root: join(repoRoot, STATE_DIRNAME), path: path.slice(STATE_DIRNAME.length + 1), registration, maxSchemaVersion,
        });
        readable.push({ path, writtenAtMs: envelope.written_at_ms, fileId: envelope.file_id });
      } catch (error) {
        if (!(error instanceof StoredLedgerFileRefused)) throw error;
        unread.push(path);
      }
    }
    readable.sort(oldestFirst);
    const most = policy.max_raw_files_per_period;
    late.push({
      day, strays: members.strays, asked: [...unread, ...readable.slice(0, most).map(file => file.path)], carried: readable.length > most,
    });
  }
  return late;
}
