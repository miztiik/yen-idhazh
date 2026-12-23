/** Which raw files does HEAD hold in each named day folder? */
import { gitText } from "./run-git";
import type { GitRun } from "./run-git";

export type DayListing = Readonly<{
  /** Regular files, as paths from the checkout, in name order. */
  files: readonly string[];
  /** Entries that are not regular files, which no reader may follow. */
  skipped: readonly string[];
}>;

const REGULAR = new Set(["100644", "100755"]);

/** One call reads one ledger's candidate folders, so its input never grows with the repository. */
export async function listDayFiles(git: GitRun, folders: readonly string[]): Promise<ReadonlyMap<string, DayListing>> {
  const listings = new Map(folders.map(folder => [folder, { files: [] as string[], skipped: [] as string[] }]));
  if (folders.length === 0) return listings;
  const printed = await gitText(git, ["ls-tree", "-z", "HEAD", "--", ...folders.map(folder => `${folder}/`)]);
  for (const row of printed.split("\0").filter(line => line !== "")) {
    const [described, path] = row.split("\t") as [string, string];
    const mode = described.split(" ")[0]!;
    const listing = listings.get(path.slice(0, path.lastIndexOf("/")));
    if (listing === undefined) throw new Error("Git listed a file outside the named day folders");
    if (path.endsWith("/index.json")) continue;
    (REGULAR.has(mode) ? listing.files : listing.skipped).push(path);
  }
  return listings;
}
