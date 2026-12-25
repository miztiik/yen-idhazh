/** Which files does one raw day folder hold that a pack could take, and which will no pack ever read? */
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { parseLedgerFilePath, type UnreadablePolicy } from "@idhazh/ledger-file-writer";
import type { FileListing } from "./list-task-files";
import { STATE_DIRNAME, type LedgerFolders } from "./name-ledger-folders";
import { rawDayFolderOf } from "./name-raw-day-folder";

// `candidates` are named as raw files of this day, so a pack can ask for them; `strays` are not, so no pack ever
// reads them and they are set aside. `refused` is a folder only a person can settle, and nothing of it is moved.
export type DayMembers =
  | Readonly<{ status: "gathered"; candidates: readonly string[]; strays: readonly string[] }>
  | Readonly<{ status: "refused" }>;

export async function gatherDayMembers(input: Readonly<{
  repoRoot: string; listing: FileListing; folders: LedgerFolders; prefix: readonly string[]; day: string; unreadable: UnreadablePolicy;
}>): Promise<DayMembers> {
  const { repoRoot, listing, folders, prefix, day, unreadable } = input;
  const folder = rawDayFolderOf(folders, day);
  const candidates: string[] = [];
  const strays: string[] = [];
  for (const path of listing.filesUnder(folder)) {
    // A folder inside the day folder is no member that can be moved.
    if (path.slice(folder.length + 1).includes("/")) return { status: "refused" };
    const location = parseLedgerFilePath(path.slice(STATE_DIRNAME.length + 1), prefix);
    if (location?.tier === "raw" && location.covers === day) candidates.push(path);
    else if (unreadable === "refuse") return { status: "refused" };
    else strays.push(path);
  }
  // Moving a stray reads it, and a link is read through, so anything but a plain file waits for a person.
  for (const path of strays) if (!(await lstat(join(repoRoot, path))).isFile()) return { status: "refused" };
  return { status: "gathered", candidates, strays };
}
