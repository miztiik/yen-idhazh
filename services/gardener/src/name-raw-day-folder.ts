/** Where does a door ledger keep the raw files of one UTC day? */
import { rawRootOf } from "./name-ledger-folders";
import type { LedgerFolders } from "./name-ledger-folders";

/** `state/raw/<ledger>/YYYY/MM/DD`, repository-relative and POSIX. */
export function rawDayFolderOf(folders: LedgerFolders, day: string): string {
  return `${rawRootOf(folders)}/${day.slice(0, 4)}/${day.slice(5, 7)}/${day.slice(8, 10)}`;
}
