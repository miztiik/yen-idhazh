/** Where does a ledger file its raw and compact files in the repository, and where does a trial root move them? */
import type { LedgerCatalog, LedgerCatalogEntry } from "@idhazh/common-contracts/ledger-catalog";
import { TaskInputError } from "./declare-task-errors";

// The two roots the ledger door files under, and the folder that holds a compact ledger's indexes. They are the
// repository's layout, spelled once here; every path below is relative to the repository and POSIX.
export const STATE_DIRNAME = "state";
export const RAW_DIRNAME = "raw";
export const COMPACT_DIRNAME = "compact";
export const INDEX_DIRNAME = "index";

export const LEDGER_PERIODS = ["daily", "monthly", "yearly"] as const;
export type LedgerPeriod = (typeof LEDGER_PERIODS)[number];
export const LEDGER_FILE_FORMATS = ["parquet", "json"] as const;
export type LedgerFileFormat = (typeof LEDGER_FILE_FORMATS)[number];

// What a compact file of each period covers: a day, a month or a year, in ASCII digits.
const COVERS_SHAPE: Record<LedgerPeriod, RegExp> = {
  daily: /^\d{4}-\d{2}-\d{2}$/,
  monthly: /^\d{4}-\d{2}$/,
  yearly: /^\d{4}$/,
};

// Trial traces keep their own folder under `raw/`, so neither trial nor production retention deletes inside the other's tree.
const TRACES_LEDGER = "traces";

/** One ledger's folder segments below `state/`, with any trial root already spliced in. */
export type LedgerFolders = Readonly<{
  name: string;
  grain: LedgerCatalogEntry["grain"];
  prefix: readonly string[];
}>;

function checkTrialSegments(segments: readonly string[]): void {
  for (const segment of segments) {
    if (segment === "" || segment === "." || segment === ".." || segment.includes("/")) {
      throw new TaskInputError(`${JSON.stringify(segment)} cannot be a folder of a trial root`);
    }
  }
}

/**
 * One ledger's folders. `trialSegments` is what a trial root names beyond `state/`: a door ledger
 * (`raw-and-compact`) takes it in front of its prefix, so the tier comes first and the trial segments right
 * after it (`state/<raw|compact>/<segments>/<ledger>`); `traces` goes under `raw/`; every other grain keeps its
 * own folder first and takes the segments right behind it.
 */
export function foldersOf(
  entry: Pick<LedgerCatalogEntry, "name" | "grain" | "prefix">, trialSegments: readonly string[] = [],
): LedgerFolders {
  checkTrialSegments(trialSegments);
  const prefix = entry.prefix.split("/");
  if (trialSegments.length === 0) return { name: entry.name, grain: entry.grain, prefix };
  if (entry.grain === "raw-and-compact") return { name: entry.name, grain: entry.grain, prefix: [...trialSegments, ...prefix] };
  if (entry.name === TRACES_LEDGER) return { name: entry.name, grain: entry.grain, prefix: [RAW_DIRNAME, entry.name, ...trialSegments] };
  return { name: entry.name, grain: entry.grain, prefix: [prefix[0] ?? "", ...trialSegments, ...prefix.slice(1)] };
}

/** The folder that holds every raw file of one ledger: `state/raw/<folders>`. */
export function rawRootOf(folders: LedgerFolders): string {
  return [STATE_DIRNAME, RAW_DIRNAME, ...folders.prefix].join("/");
}

/** The folder that holds everything one ledger packed: `state/compact/<folders>`. */
export function compactFolderOf(folders: LedgerFolders): string {
  return [STATE_DIRNAME, COMPACT_DIRNAME, ...folders.prefix].join("/");
}

/** The folder that holds one ledger's files of one period: `state/compact/<folders>/<period>`. */
export function compactRootOf(folders: LedgerFolders, period: LedgerPeriod): string {
  return `${compactFolderOf(folders)}/${period}`;
}

/**
 * Where one compact period's file sits, named for what it covers: `daily/<YYYY>/<MM>/<DD>`,
 * `monthly/<YYYY>/<MM>` or `yearly/<YYYY>/<YYYY>`. `covers` has to be the shape `period` covers, or this
 * refuses rather than file a month under a day - which is also what keeps any other character out of a path.
 */
export function compactPathOf(
  folders: LedgerFolders, period: LedgerPeriod, covers: string, format: LedgerFileFormat = "parquet",
): string {
  if (!COVERS_SHAPE[period].test(covers)) {
    throw new TaskInputError(
      `${JSON.stringify(covers)} is not a ${period} period: a daily file covers YYYY-MM-DD, a monthly file covers YYYY-MM and a yearly file covers YYYY`,
    );
  }
  const parts = covers.split("-");
  const leaf = parts.pop() ?? covers;
  return [compactRootOf(folders, period), ...(parts.length === 0 ? [leaf] : parts), `${leaf}.${format}`].join("/");
}

const parentOf = (path: string): string => path.slice(0, path.lastIndexOf("/"));

/** The folder a `YYYY-MM` month's day files sit in. */
export function dailyMonthFolderOf(folders: LedgerFolders, month: string): string {
  return parentOf(compactPathOf(folders, "daily", `${month}-01`));
}

/** The folder a `YYYY` year's month files sit in. */
export function monthlyYearFolderOf(folders: LedgerFolders, year: string): string {
  return parentOf(compactPathOf(folders, "monthly", `${year}-01`));
}

/** Where the listing of one compact period sits: `state/compact/<folders>/index/<period>.json`. */
export function compactIndexPathOf(folders: LedgerFolders, period: LedgerPeriod): string {
  return `${compactFolderOf(folders)}/${INDEX_DIRNAME}/${period}.json`;
}

/** Where one ledger's three indexes - its marks - sit, in period order. A listing built path by path names them, so a pass never asks for a mark its listing left out. */
export function compactIndexPathsOf(folders: LedgerFolders): string[] {
  return LEDGER_PERIODS.map(period => compactIndexPathOf(folders, period));
}

/**
 * Where `ledger` sits under `state/`, for a parity check: the raw root of a door ledger, else its own folder.
 * A ledger under the two roots has two folders rather than one, so only another grain has a tree folder.
 */
export function stagedPathOf(folders: LedgerFolders): string {
  return folders.grain === "raw-and-compact" ? rawRootOf(folders) : [STATE_DIRNAME, ...folders.prefix].join("/");
}

/** The door ledger filed at these folders inside one root, or undefined. */
export function doorLedgerAt(catalog: LedgerCatalog, folders: readonly string[]): LedgerCatalogEntry | undefined {
  const wanted = folders.join("/");
  return catalog.entries.find(entry => entry.grain === "raw-and-compact" && entry.prefix === wanted);
}
