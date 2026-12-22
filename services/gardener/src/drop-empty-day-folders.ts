/** Which empty date folders does a deleted file leave behind, and are they removed? */
import { MONTH_OR_DAY_SEGMENT_WIDTH, YEAR_SEGMENT_WIDTH, isDateSegment } from "./name-date-segments";
import { removeFolderIfEmpty } from "./remove-folder-if-empty";

// A reader of a day tree walks every year and month folder it finds, so a deletion that left them would make the
// walk cost more each year while removing the rows that walk exists to read. The climb takes away the day, the
// month and the year a file leaves empty, and stops at the first folder that holds anything or is not a date.

// A day folder is `<YYYY>/<MM>/<DD>/`, so a file inside it leaves at most this many folders to take away.
const DAY_FOLDER_LEVELS = 3;

/**
 * Remove every date folder the deletion of `deletedPath` (repository-relative, POSIX) left empty behind it. It
 * climbs while the folder's own name is a date segment, so a ledger's root is never a date segment and the climb
 * stops there without being told where.
 */
export async function dropEmptyDayFolders(repoRoot: string, deletedPath: string): Promise<void> {
  const segments = deletedPath.split("/").slice(0, -1);
  for (let level = 0; level < DAY_FOLDER_LEVELS; level += 1) {
    const name = segments.at(-1) ?? "";
    if (!isDateSegment(name, MONTH_OR_DAY_SEGMENT_WIDTH) && !isDateSegment(name, YEAR_SEGMENT_WIDTH)) return;
    if (!await removeFolderIfEmpty(repoRoot, segments.join("/"))) return;
    segments.pop();
  }
}
