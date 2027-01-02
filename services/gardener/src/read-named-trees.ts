/** Which members does a dated tree hold, read from a listing's names and never from the disk? */
import { DigestItemIdSchema } from "@idhazh/common-contracts";
import type { EmitGardenerEvent } from "./declare-gardener-event-sink";
import { TaskInputError } from "./declare-task-errors";
import type { FileListing } from "./list-task-files";
import { compactPathOf, rawRootOf } from "./name-ledger-folders";
import type { LedgerFolders, LedgerPeriod } from "./name-ledger-folders";
import { daysFromTo, isMonthStem } from "./name-utc-periods";

// Each tree a Gardener task keeps has a grammar: a published day's folder of pictures, `YYYY-MM` month files, a
// trace under its day's folders, a ledger's raw day folders and its compact files. A task reads the grammar off
// the names its `FileListing` holds, which is what lets it decide from a commit whose files it never downloaded.
//
// A walk covers the periods the listing names under its root. A wake names the day and month folders each task
// reads, so a walk over a tree's root answers for those periods and says nothing of the rest of the tree. It
// reads through `namedFiles`, which says so by its name, never through `filesUnder`, which refuses a folder no
// step named. A name git cannot hold - an empty folder - is the one thing only the disk can show, and no task
// decides anything from one. Every path here is repository-relative and POSIX.

const compare = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

function compareSegments(left: readonly string[], right: readonly string[]): number {
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    const order = compare(left[index] ?? "", right[index] ?? "");
    if (order !== 0) return order;
  }
  return left.length - right.length;
}

// Every listed file inside the periods named under `root`, as segments below it, in order. With `folders`,
// every file under those named folders of `root` alone.
function below(listing: FileListing, root: string, folders?: readonly string[]): string[][] {
  const files = folders === undefined ? listing.namedFiles(root) : folders.flatMap(folder => listing.filesUnder(folder));
  return files.map(path => path.slice(root.length + 1).split("/")).sort(compareSegments);
}

const parentOf = (path: string): string => path.slice(0, Math.max(path.lastIndexOf("/"), 0));
const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
const stemOf = (path: string): string => {
  const name = nameOf(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
};

const dayFolder = (root: string, day: string): string => `${root}/${day.slice(0, 4)}/${day.slice(5, 7)}/${day.slice(8, 10)}`;

/** One published day's folder, its date, and the files directly inside it, by name. */
export type DatedDay = Readonly<{ published: string; folder: string; files: readonly string[] }>;

/**
 * Every `YYYY/MM/DD/` day folder of a published tree among these named days, oldest first, with the files each
 * day holds directly. A day that holds no file is not listed.
 */
export function datedDays(listing: FileListing, root: string, days: Iterable<string>): DatedDay[] {
  const found: DatedDay[] = [];
  for (const published of [...new Set(days)].sort()) {
    const folder = dayFolder(root, published);
    const files = listing.filesUnder(folder).filter(path => parentOf(path) === folder);
    if (files.length > 0) found.push({ published, folder, files });
  }
  return found;
}

// The files of one published day named for an item: a picture is `<item id>.<suffix>`.
const visualsIn = (day: DatedDay, without: ReadonlySet<string>): string[] =>
  day.files.filter(path => DigestItemIdSchema.safeParse(stemOf(path)).success && !without.has(path));

/** Every picture in the named day folders, in path order. */
export function visualsOlderThan(listing: FileListing, root: string, days: Iterable<string>): string[] {
  return datedDays(listing, root, days).flatMap(day => visualsIn(day, new Set()));
}

/**
 * The published day of the oldest picture the tree holds on this day, or null. `without` is what a pass has just
 * deleted, which the listing, read before the pass, still names.
 */
export function oldestVisual(listing: FileListing, root: string, day: string, without: Iterable<string> = []): string | null {
  const folder = dayFolder(root, day);
  const files = listing.filesUnder(folder).filter(path => parentOf(path) === folder);
  return visualsIn({ published: day, folder, files }, new Set(without)).length > 0 ? day : null;
}

/** What a tree weighs, and under which of its top-level children, from the listing's sizes rather than the disk. */
export type TreeWeight = Readonly<{ bytes_used: number; files: number; by_directory: Readonly<Record<string, number>> }>;

export function measureTree(listing: FileListing, root: string): TreeWeight {
  const byDirectory: Record<string, number> = {};
  let files = 0;
  let total = 0;
  for (const parts of below(listing, root)) {
    const size = listing.sizeOf(`${root}/${parts.join("/")}`);
    const top = parts[0] ?? "";
    byDirectory[top] = (byDirectory[top] ?? 0) + size;
    total += size;
    files += 1;
  }
  return { bytes_used: total, files, by_directory: byDirectory };
}

/** The bytes in these named days, including every file inside each day. */
export function measureDays(listing: FileListing, root: string, days: Iterable<string>): number {
  let total = 0;
  for (const day of [...new Set(days)].sort()) {
    for (const path of listing.filesUnder(dayFolder(root, day))) total += listing.sizeOf(path);
  }
  return total;
}

/**
 * The bytes in every day folder from `firstKept` to `today`, which are listed now; 0 when the tree holds nothing and
 * null when the window keeps every day, because then the days are not a fixed number.
 */
export async function measureKeptDays(
  listing: FileListing, root: string | null, firstKept: string | null, today: string,
): Promise<number | null> {
  if (firstKept === null) return null;
  if (root === null) return 0;
  const days = daysFromTo(firstKept, today);
  return measureDays(await listing.name(days.map(day => dayFolder(root, day))), root, days);
}

/** Every file under `root`, or every one ending in `suffix`, in path order: for a tree whose members are dated by a rule over the whole path. */
export function filesNamed(listing: FileListing, root: string, suffix?: string): string[] {
  return below(listing, root).map(parts => `${root}/${parts.join("/")}`).filter(path => suffix === undefined || path.endsWith(suffix));
}

// A path segment of a date: exactly this many ASCII digits.
const isSegment = (name: string, width: number): boolean => name.length === width && /^[0-9]+$/.test(name);

/**
 * Every UTC day a ledger has a raw folder with something in it for, oldest first, over the periods the listing
 * names under the raw root, or over these months' folders alone, each one a step named. A name that is not a
 * `YYYY/MM/DD` folder is said once, as `RawFileSkipped`.
 */
export function rawDays(
  listing: FileListing, folders: LedgerFolders, emit: EmitGardenerEvent, options: { months?: Iterable<string> } = {},
): string[] {
  const root = rawRootOf(folders);
  const months = options.months === undefined ? undefined : [...new Set(options.months)].sort();
  for (const month of months ?? []) {
    if (!isMonthStem(month)) throw new TaskInputError(`${JSON.stringify(month)} is not a real YYYY-MM month`);
  }
  const days = new Set<string>();
  for (const parts of below(listing, root, months?.map(month => `${root}/${month.slice(0, 4)}/${month.slice(5, 7)}`))) {
    const [year = "", month = "", day = ""] = parts;
    if (parts.length > 3 && isSegment(year, 4) && isSegment(month, 2) && isSegment(day, 2)) {
      days.add(`${year}-${month}-${day}`);
      continue;
    }
    emit("RawFileSkipped", { severity: "warning", path: `${root}/${parts.join("/")}` });
  }
  return [...days].sort();
}

// The formats a ledger file may be written in, in the order they are looked for.
const FORMATS = ["parquet", "json"] as const;

/** The compact file of one period, whichever format wrote it, or null when there is none. */
export function compactFile(listing: FileListing, folders: LedgerFolders, period: LedgerPeriod, covers: string): string | null {
  for (const format of FORMATS) {
    const found = compactPathOf(folders, period, covers, format);
    if (listing.holds(found)) return found;
  }
  return null;
}
