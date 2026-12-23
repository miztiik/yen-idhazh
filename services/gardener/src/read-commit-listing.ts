/** Which files does the commit hold at the named period paths, what does each weigh, and how does the checkout widen for the ones a task reads? */
import { containsPath } from "./decide-owned-folders";
import { TaskInputError } from "./declare-task-errors";
import { FileListing } from "./list-task-files";
import { weighDiskPaths } from "./list-disk-files";
import { runGitChecked } from "./run-git";
import type { RunGit } from "./run-git";
import { parseTree, sizesFromGithub, sizesOf } from "./size-listed-files";
import type { TreeEntry, TreeReader } from "./size-listed-files";

// Leave headroom below Windows' 32K process command-line limit. A protocol constant of the host's process model.
const MAX_PATHSPEC_CHARACTERS = 16_000;
// The ignored folder a run keeps its evidence and staged files in. A sparse checkout deletes ignored files outside it.
const SCRATCH_FOLDER = "backend/var";

/** Split named git pathspecs before the process command line can overflow. */
export function pathspecBatches(paths: readonly string[]): string[][] {
  const batches: string[][] = [];
  let current: string[] = [];
  let characters = 0;
  for (const path of [...new Set(paths)].sort()) {
    const size = path.length + 1;
    if (size > MAX_PATHSPEC_CHARACTERS) throw new TaskInputError("a git pathspec is too long to list safely");
    if (current.length > 0 && characters + size > MAX_PATHSPEC_CHARACTERS) {
      batches.push(current);
      current = [];
      characters = 0;
    }
    current.push(path);
    characters += size;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

/** The git commands a shard runs in one checkout, every one with lazy fetching off but the one that widens it. */
export class CommitCheckout {
  constructor(private readonly run: RunGit) {}

  /** Which exact configured folders the commit holds, without listing their children. */
  async committedFolders(owned: readonly string[]): Promise<ReadonlySet<string>> {
    if (owned.length === 0) return new Set();
    const listed = await runGitChecked(this.run, ["ls-tree", "-d", "--name-only", "-z", "HEAD", "--", ...owned.map(folder => folder.replace(/\/+$/, ""))]);
    return new Set(listed.split("\0").filter(name => name !== ""));
  }

  /** The commit's tree ids at these paths, without listing their children. `.` is the commit's own tree. */
  async treeIds(paths: readonly string[]): Promise<Map<string, string>> {
    if (paths.length === 0) return new Map();
    const queries = paths.map(path => (path === "." ? "HEAD^{tree}" : `HEAD:${path}`));
    const printed = await runGitChecked(
      this.run, ["cat-file", "-Z", "--batch-check=%(objectname) %(objecttype)"], { input: queries.map(query => `${query}\0`).join("") },
    );
    const rows = printed.split("\0").slice(0, -1);
    if (rows.length !== paths.length) throw new TaskInputError("git answered a different number of trees than were asked about");
    const found = new Map<string, string>();
    rows.forEach((row, index) => {
      const space = row.lastIndexOf(" ");
      if (row.slice(space + 1) === "tree") found.set(paths[index] ?? "", row.slice(0, space));
    });
    return found;
  }

  /**
   * Every file under these named period paths, with git's size where it has one, in path order. Bounded groups
   * of pathspecs keep the command below the host's process limit. Each call reads trees and never file contents:
   * a file the clone never downloaded is named with no size, because git prints `BAD`.
   */
  async listFiles(paths: readonly string[]): Promise<TreeEntry[]> {
    const found = new Map<string, TreeEntry>();
    for (const batch of pathspecBatches(paths)) {
      for (const entry of parseTree(await runGitChecked(this.run, ["ls-tree", "-r", "-l", "-z", "HEAD", "--", ...batch]))) {
        found.set(entry.path, entry);
      }
    }
    return [...found.keys()].sort().map(path => found.get(path) as TreeEntry);
  }

  /**
   * Add these folders, or the files beside these files, to the sparse checkout. One call, which a partial clone
   * serves with one download. The names go on standard input, so none of them can be read as an option, and
   * `--skip-checks` lets an entry name a file, which brings the files beside it and no folder below it. The call
   * also names the run's scratch folder, or git would delete it.
   */
  async widen(entries: readonly string[]): Promise<void> {
    if (entries.some(entry => /[\r\n]/.test(entry))) throw new TaskInputError("a widening entry cannot hold a line break");
    await runGitChecked(this.run, ["sparse-checkout", "add", "--skip-checks", "--stdin"], {
      input: [SCRATCH_FOLDER, ...entries].map(entry => `${entry}\n`).join(""), fetches: true,
    });
  }
}

export type CommitListingRequest = Readonly<{
  checkout: CommitCheckout;
  repoRoot: string;
  // Every folder the listing answers for, and the named period paths it is built from.
  folders: readonly string[];
  periodPaths: readonly string[];
  // The one network boundary: GitHub's tree metadata, asked only for files git printed no size for.
  trees: TreeReader;
  // The most bytes the shard may download, which a step that chooses its periods by it asks the listing about.
  budget?: number | null;
  // Declared folders served from files already on disk, never from git: the local input a shard was handed.
  localFolders?: readonly string[];
}>;

/**
 * Every file at the named periods, from local input or from the commit. The listing answers only for these
 * paths, and refuses a path under its folders that none of them names. Local folders use already-acquired files
 * and never enter git listing, size lookup or widening. The rest use git's size where the clone holds the file,
 * and for one it never downloaded, GitHub's tree metadata from the immediate parent, matched by blob id. A step
 * that names a period as it runs has it listed the same way, from the same commit. The checkout is widened only
 * by a file the commit lists, a folder above one, or a name directly inside such a folder, so a name a task hands
 * back never widens it where the commit holds nothing.
 */
export async function readCommitListing(request: CommitListingRequest): Promise<FileListing> {
  const chosen = [...new Set(request.folders)].sort();
  const named = [...new Set(request.periodPaths)].sort();
  const local = [...new Set(request.localFolders ?? [])].sort();
  if (local.some(folder => !chosen.includes(folder))) throw new TaskInputError("local folders must be declared in the listing");
  const budget = request.budget ?? null;
  const isLocal = (path: string): boolean => local.some(folder => containsPath(path, folder));
  const weighLocal = (wanted: readonly string[]) => weighDiskPaths(request.repoRoot, wanted.filter(isLocal));

  if (local.length > 0 && local.length === chosen.length) {
    return FileListing.fromDisk(request.repoRoot, local, { paths: named.filter(isLocal), budget });
  }

  const listed = new Set<string>();
  const above = new Set<string>();
  const remember = (entries: readonly TreeEntry[]): void => {
    for (const entry of entries) {
      listed.add(entry.path);
      const parts = entry.path.split("/");
      for (let length = 1; length < parts.length; length += 1) above.add(parts.slice(0, length).join("/"));
    }
  };
  const askGithub = async (entries: readonly TreeEntry[]): Promise<Map<string, number>> => {
    const unsized = entries.filter(entry => entry.size === null);
    if (unsized.length === 0) return new Map();
    const parents = [...new Set(unsized.map(entry => (entry.path.includes("/") ? entry.path.slice(0, entry.path.lastIndexOf("/")) : ".")))].sort();
    return sizesFromGithub(request.trees, unsized, await request.checkout.treeIds(parents));
  };

  const entries = await request.checkout.listFiles(named.filter(path => !isLocal(path)));
  remember(entries);
  const lister = async (wanted: readonly string[]): Promise<Map<string, number>> => {
    const found = await request.checkout.listFiles(wanted.filter(path => !isLocal(path)));
    remember(found);
    return new Map([...sizesOf(found, await askGithub(found)), ...await weighLocal(wanted)]);
  };
  const widen = async (wanted: readonly string[]): Promise<void> => {
    const git = wanted.filter(path => !isLocal(path));
    if (git.length === 0) return;
    const stray = git.find(entry => !listed.has(entry) && !above.has(entry) && !above.has(entry.includes("/") ? entry.slice(0, entry.lastIndexOf("/")) : ""));
    if (stray !== undefined) {
      throw new TaskInputError(`${stray} is not a file the commit lists or a folder that holds one, so the checkout is not widened by it`);
    }
    await request.checkout.widen(git);
  };

  return FileListing.fromCommit({
    repoRoot: request.repoRoot, folders: chosen, entries, githubSizes: await askGithub(entries), paths: named, widen, lister, budget,
    localSizes: await weighLocal(named),
  });
}
