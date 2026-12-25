/** Which files does the commit hold under a task's folders, and what does each weigh? */
import { statSync } from "node:fs";
import { join } from "node:path";
import {
  FileNotFetchedError, OverBudgetError, PathNotNamedError, TaskInputError,
} from "./declare-task-errors";
import { isCanonicalRepoPath, weighDiskPaths } from "./list-disk-files";
import { sizesOf } from "./size-listed-files";
import type { TreeEntry } from "./size-listed-files";

// A task decides from names: the day a file records, the month it falls in, whether a picture is past its window.
// Those names come from one listing a shard builds once, and each task is handed the part of it that covers the
// folders its declaration owns or reads. A task never walks the disk to learn what is there.
//
// Three builders make the same listing, and each records the paths it was given. `fromPaths` weighs only
// supplied files and never discovers siblings. `fromCommit` takes what `git ls-tree -r -l` printed for the named
// period paths of the commit the shard checked out, with a size from git where the clone holds the file and from
// GitHub's parent tree metadata where it never downloaded it. `fromDisk` walks only the named day, month or
// run-directory paths it is given, for an operator's run and for tests.
//
// A step that chooses its periods as it runs names them then (`name`): the listing answers also for those paths,
// listed by the builder's own lister in one call. A path the listing already answers for is not listed again, so
// a naming never brings back a file an earlier task of the shard deleted.
//
// A folder outside the listing is refused, never read as empty. A path no step named is refused, never answered
// "not held": the listing looked only at the paths it was given, and "not held" there would be a guess. A
// declared folder the commit does not hold answers empty, because nothing has written one yet. `filesUnder`
// answers for all of a folder or for none of it; `namedFiles` is the walk over the named periods inside it.
//
// Content arrives before it is read, a folder at a time: `fetch` widens the checkout in one call, by whole
// folders or by the files directly inside a file's own folder, then checks that every listed file it brought is
// on disk. A file the commit holds and the checkout lacks is fetched or the task fails; it is never taken for a
// member that is not there. `cost` says what a fetch would download from the listing's own sizes, `room` what is
// left of the shard's budget, and `fetchWithinBudget` refuses before anything is downloaded.
//
// A task sees what the shard's earlier tasks changed (`settled`): the listing drops what they deleted and adds
// what they wrote, and a file added counts as named.

/** Lists every file the commit holds at or under these repository paths, with its size in bytes. Each builder brings its own. */
export type Lister = (paths: readonly string[]) => Promise<ReadonlyMap<string, number>>;

/** Widens a sparse checkout by these entries in one call. */
export type Widen = (entries: readonly string[]) => Promise<void>;

// The files the shard has seen, fetched and listed that no task's listing owns on its own: what every task of one shard shares.
class Checkout {
  // Every file a widening put on disk, with its size.
  readonly added = new Map<string, number>();
  // Every path a step named after the listing was built, and every file listed under those paths.
  readonly namedLater = new Set<string>();
  readonly listedLater = new Map<string, number>();

  constructor(
    readonly repoRoot: string,
    // Null for a listing read off the disk, which has nothing to widen.
    readonly widen: Widen | null,
    // Every folder the shard listed, which is what a download is counted under.
    readonly folders: readonly string[],
    // Null for a listing built from named files alone, which can name nothing more.
    readonly lister: Lister | null,
    // The most bytes the shard may download for its tasks in all; null answers to none.
    readonly budget: number | null,
  ) {}
}

const compare = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);
const sortedUnique = (values: Iterable<string>): string[] => [...new Set(values)].sort(compare);

// A repository folder as the listing spells it: POSIX, no trailing slash.
const folderOf = (name: string): string => name.trim().replace(/\/+$/, "");
const inside = (path: string, folder: string): boolean => path === folder || path.startsWith(`${folder}/`);
const parentOf = (path: string): string => path.slice(0, Math.max(path.lastIndexOf("/"), 0));

function shared(left: string, right: string): number {
  const mine = left.split("/");
  const theirs = right.split("/");
  let count = 0;
  while (count < mine.length && count < theirs.length && mine[count] === theirs[count]) count += 1;
  return count;
}

// The named paths sharing the most leading segments with `path`, as a refusal says them.
function nearest(path: string, named: readonly string[]): string {
  if (named.length === 0) return "No step named any path under it";
  const closest = Math.max(...named.map(other => shared(path, other)));
  const found = named.filter(other => shared(path, other) === closest);
  if (found.length === 1) return `The nearest path a step named is ${found[0]}`;
  return `The nearest paths a step named run from ${found[0]} to ${found.at(-1)} (${found.length} paths)`;
}

const onDisk = (repoRoot: string, path: string): boolean => {
  try {
    return statSync(join(repoRoot, ...path.split("/"))).isFile();
  } catch {
    return false;
  }
};

const sizeOnDisk = (repoRoot: string, path: string): number => statSync(join(repoRoot, ...path.split("/"))).size;

function sortedSizes(sizes: Iterable<[string, number]>): Map<string, number> {
  return new Map([...sizes].sort((left, right) => compare(left[0], right[0])));
}

export type CommitListingInput = Readonly<{
  repoRoot: string;
  folders: Iterable<string>;
  entries: Iterable<TreeEntry>;
  // By blob id, for every file git printed no size for.
  githubSizes: ReadonlyMap<string, number>;
  // The period paths `git ls-tree` was asked about, which is what the listing answers for.
  paths: Iterable<string>;
  widen: Widen;
  // Lists the same commit for a path a step names later; without one, `name` refuses.
  lister?: Lister;
  budget?: number | null;
  // Files already on disk that the listing answers for beside the commit's: a folder served by the local input.
  localSizes?: ReadonlyMap<string, number>;
}>;

/** The files under some folders, by repository path, and what each weighs. */
export class FileListing {
  private constructor(
    // The folders this listing answers for, sorted. Asking about anything else is refused.
    readonly folders: readonly string[],
    // Every path a step named for this listing - a file or a period folder - sorted. A path under a listed
    // folder that is not one of these, under one, or above one is refused.
    readonly named: readonly string[],
    // Every file the shard listed, by repository path, in path order. A task's view shares it and answers only for its own folders.
    readonly sizes: ReadonlyMap<string, number>,
    private readonly checkout: Checkout,
  ) {}

  /** Weigh only supplied files under the declared folders, without discovering siblings. */
  static async fromPaths(repoRoot: string, paths: Iterable<string>, options: { folders: Iterable<string> }): Promise<FileListing> {
    const chosen = sortedUnique([...options.folders].map(folderOf));
    const sizes = new Map<string, number>();
    for (const name of sortedUnique([...paths].map(folderOf))) {
      if (!isCanonicalRepoPath(name)) throw new TaskInputError("a named path must be canonical and relative");
      if (!chosen.some(folder => inside(name, folder))) throw new TaskInputError(`${name} is outside the listing's declared folders`);
      const found = (await weighDiskPaths(repoRoot, [name])).get(name);
      if (found === undefined) throw new TaskInputError(`${name} is not a regular file, so it has no size to weigh`);
      sizes.set(name, found);
    }
    return new FileListing(chosen, [...sizes.keys()], sizes, new Checkout(repoRoot, null, chosen, null, null));
  }

  /**
   * Every file under these named period paths, weighed on disk. A path named later is walked the same way, so a
   * step that names its periods as it runs reads the disk exactly as this listing did. A supplied task budget
   * records zero transfer for these acquired files; without one the listing is an unmeasured local one.
   */
  static async fromDisk(
    repoRoot: string, folders: Iterable<string>, options: { paths: Iterable<string>; budget?: number | null },
  ): Promise<FileListing> {
    const chosen = sortedUnique([...folders].map(folderOf));
    const named = sortedUnique([...options.paths].map(folderOf));
    for (const name of named) {
      if (!isCanonicalRepoPath(name)) throw new TaskInputError(`${name} is outside the checkout`);
      if (!chosen.some(folder => inside(name, folder))) throw new TaskInputError(`${name} is outside the listing's declared folders`);
    }
    return new FileListing(
      chosen, named, await weighDiskPaths(repoRoot, named),
      new Checkout(repoRoot, null, chosen, names => weighDiskPaths(repoRoot, names), options.budget ?? null),
    );
  }

  /**
   * The files the commit holds under these folders, each with a size or a refusal. `paths` are the period paths
   * `git ls-tree` was asked about, so they are what the listing answers for. A file neither git nor GitHub can
   * size is refused by name. `budget` is the most bytes the shard may download, which `room` and
   * `fetchWithinBudget` answer to; null answers to none.
   */
  static fromCommit(input: CommitListingInput): FileListing {
    const chosen = sortedUnique([...input.folders].map(folderOf));
    const sized = sizesOf([...input.entries].filter(entry => chosen.some(folder => inside(entry.path, folder))), input.githubSizes);
    return new FileListing(
      chosen,
      sortedUnique([...input.paths].map(folderOf)),
      sortedSizes([...sized, ...(input.localSizes ?? [])]),
      new Checkout(input.repoRoot, input.widen, chosen, input.lister ?? null, input.budget ?? null),
    );
  }

  get repoRoot(): string {
    return this.checkout.repoRoot;
  }

  /** The most bytes the shard may download for its tasks, or null when it answers to none. */
  get budget(): number | null {
    return this.checkout.budget;
  }

  /** The part of this listing that covers these folders, sharing its checkout. */
  within(folders: Iterable<string>): FileListing {
    const chosen = sortedUnique([...folders].map(folderOf));
    for (const folder of chosen) this.refuseOutside(folder);
    return new FileListing(chosen, this.named, this.sizes, this.checkout);
  }

  private refuseOutside(path: string): void {
    if (this.folders.some(folder => inside(path, folder))) return;
    throw new TaskInputError(
      `${path} is not under a folder this task owns or reads (${this.folders.join(", ") || "it names none"}), so none of its names are listed. Declare the folder under owns or reads`,
    );
  }

  // Refuse a path no step named, because the listing never looked there. A path passes when a step named it, a
  // folder above it, or a path inside it: a file can hold no path, and fetching a folder brings what was named inside it.
  private refuseUnnamed(path: string): void {
    if (this.sawAnyOf(path)) return;
    const folder = this.folders.find(held => inside(path, held)) ?? "";
    const near = nearest(path, this.named.filter(named => inside(named, folder)));
    throw new PathNotNamedError(
      `${path} is under ${folder}, which this task owns or reads, but no step named it: the listing never looked there, so it cannot say whether the commit holds it. ${near}. A step reads only inside the periods its task named`,
    );
  }

  /** Whether the listing saw any of a path: a step named it, a folder above it, or a path inside it. */
  sawAnyOf(path: string): boolean {
    const relative = folderOf(path);
    this.refuseOutside(relative);
    return this.named.some(named => inside(relative, named) || inside(named, relative));
  }

  /** Whether the listing saw all at or under a path: a step named it, or a folder above it. */
  answersFor(path: string): boolean {
    const relative = folderOf(path);
    return this.named.some(named => inside(relative, named));
  }

  private listedUnder(relative: string): string[] {
    return [...this.sizes.keys()].filter(path => path.startsWith(`${relative}/`));
  }

  /**
   * Every file the commit holds under this folder, in path order. Only a folder a step named, or one inside such
   * a folder, is answered: anywhere else the listing has seen part of the folder at most, and a folder that
   * merely holds named periods is refused as well as one beside them. `namedFiles` walks the named periods instead.
   */
  filesUnder(folder: string): string[] {
    const relative = folderOf(folder);
    this.refuseOutside(relative);
    if (!this.answersFor(relative)) {
      const area = this.folders.find(held => inside(relative, held)) ?? "";
      const near = nearest(relative, this.named.filter(named => inside(named, area)));
      throw new PathNotNamedError(
        `${relative} is not a path a step named, nor inside one, so the listing holds only the periods named inside ${area} and cannot say what all of ${relative} holds. ${near}. Walk the named periods with namedFiles`,
      );
    }
    return this.listedUnder(relative);
  }

  /**
   * Every listed file inside the periods a step named at, above or under this folder: the walk for a tree whose
   * periods a task named one by one. It says nothing of the rest of the folder, and a folder with no named
   * period at, above or under it is refused, as `holds` refuses a path there.
   */
  namedFiles(folder: string): string[] {
    const relative = folderOf(folder);
    this.refuseUnnamed(relative);
    return this.listedUnder(relative);
  }

  /**
   * This listing, answering also for these paths: what the commit holds at or under each. A path at or inside a
   * named one is not listed again, and a file listed inside one is passed over, so a naming never brings back a
   * file an earlier task of the shard deleted. What the lister found is recorded for the shard, for `listed`
   * and `settled`.
   */
  async name(paths: Iterable<string>): Promise<FileListing> {
    const wanted = sortedUnique([...paths].map(folderOf));
    for (const path of wanted) {
      if (!isCanonicalRepoPath(path)) throw new TaskInputError(`${path} is not a canonical repository path`);
      this.refuseOutside(path);
    }
    const unanswered = wanted.filter(path => !this.answersFor(path));
    const fresh = unanswered.filter(path => !unanswered.some(other => path !== other && inside(path, other)));
    if (fresh.length === 0) return this;
    const lister = this.checkout.lister;
    if (lister === null) {
      throw new TaskInputError(`${fresh[0]} cannot be named now: this listing was built from named files and has no lister to list more`);
    }
    const found = new Map<string, number>();
    for (const [path, size] of await lister(fresh)) {
      if (fresh.some(named => inside(path, named)) && !this.answersFor(path)) found.set(path, size);
    }
    for (const path of fresh) this.checkout.namedLater.add(path);
    for (const [path, size] of found) this.checkout.listedLater.set(path, size);
    return new FileListing(this.folders, sortedUnique([...this.named, ...fresh]), sortedSizes([...this.sizes, ...found]), this.checkout);
  }

  /**
   * Every file this listing was built with, and every file a later naming listed. What a shard's deletions are
   * held to: a file a task deleted is one the shard listed from the commit, when the listing was built or when a
   * step named its period later.
   */
  listed(): ReadonlySet<string> {
    return new Set([...this.sizes.keys(), ...this.checkout.listedLater.keys()]);
  }

  /** Whether the commit holds this file. A path no step named is refused. */
  holds(path: string): boolean {
    const relative = folderOf(path);
    this.refuseUnnamed(relative);
    return this.sizes.has(relative);
  }

  /** What one listed file weighs, in bytes. */
  sizeOf(path: string): number {
    const relative = folderOf(path);
    this.refuseUnnamed(relative);
    const size = this.sizes.get(relative);
    if (size === undefined) throw new TaskInputError(`${relative} is not a file the listing holds, so it has no size`);
    return size;
  }

  // What one widening entry puts on disk of what is listed. A sparse checkout takes a folder whole, and it always
  // takes the files directly inside every folder above one it takes. An entry that names a file takes no folder,
  // so it brings only the files beside it.
  private brought(entry: string): string[] {
    const above = new Set<string>();
    for (let parent = parentOf(entry); parent !== ""; parent = parentOf(parent)) above.add(parent);
    return [...this.sizes.keys()].filter(path => path.startsWith(`${entry}/`) || above.has(parentOf(path)));
  }

  // What one fetch of these brings of what is listed, by entry, and what the checkout lacks. `fetch` and `cost`
  // both ask this, so what a step is told a fetch costs is what the fetch downloads. A folder the commit does not
  // hold is passed over; a folder or file no step named is refused, as `holds` refuses it.
  private wanted(folders: Iterable<string>, beside: Iterable<string>): { wanted: Map<string, string[]>; absent: string[] } {
    const entries: string[] = [];
    for (const folder of folders) {
      const relative = folderOf(folder);
      this.refuseUnnamed(relative);
      if (this.listedUnder(relative).length > 0) entries.push(relative);
    }
    for (const file of beside) {
      const relative = folderOf(file);
      this.refuseUnnamed(relative);
      if (!this.sizes.has(relative)) throw new TaskInputError(`${relative} is not a file the listing holds`);
      entries.push(relative);
    }
    const wanted = new Map(entries.map(entry => [entry, this.brought(entry)] as const));
    const brought = sortedUnique([...wanted.values()].flat());
    return { wanted, absent: brought.filter(path => !onDisk(this.repoRoot, path)) };
  }

  /**
   * Put these folders' files, and the files directly beside these files, on disk. One widening of the checkout
   * for the whole call, which a partial clone serves with one download, by exactly the entries that bring a file
   * the checkout lacks. A folder the commit does not hold is passed over, because there is nothing in it to read.
   * Every listed file brought is on disk afterwards, or this raises naming the first one missing.
   */
  async fetch(folders: Iterable<string> = [], options: { beside?: Iterable<string> } = {}): Promise<void> {
    const { wanted, absent } = this.wanted(folders, options.beside ?? []);
    if (absent.length > 0 && this.checkout.widen !== null) {
      const lacking = new Set(absent);
      await this.checkout.widen([...wanted].filter(([, held]) => held.some(path => lacking.has(path))).map(([entry]) => entry));
    }
    const missing = absent.filter(path => !onDisk(this.repoRoot, path));
    if (missing.length > 0) {
      throw new FileNotFetchedError(
        `${missing[0]} is in the commit and still not on disk after the checkout was widened for it (${missing.length} such files). A task does not read an absent file as a missing member`,
      );
    }
    for (const path of absent) this.checkout.added.set(path, this.sizes.get(path) ?? 0);
  }

  /** How many bytes are left of the shard's download budget, or null when it has none. */
  room(): number | null {
    if (this.checkout.budget === null) return null;
    let downloaded = 0;
    for (const size of this.checkout.added.values()) downloaded += size;
    return this.checkout.budget - downloaded;
  }

  /** The listed files fetching these would bring that the checkout lacks, with their sizes: a file two folders both bring is named once. */
  lacking(folders: Iterable<string> = [], options: { beside?: Iterable<string> } = {}): Map<string, number> {
    const { absent } = this.wanted(folders, options.beside ?? []);
    return new Map(absent.map(path => [path, this.sizes.get(path) ?? 0] as const));
  }

  /** How many bytes fetching these would download now: what `lacking` names, added up. */
  cost(folders: Iterable<string> = [], options: { beside?: Iterable<string> } = {}): number {
    let total = 0;
    for (const size of this.lacking(folders, options).values()) total += size;
    return total;
  }

  /** `fetch`, refused with `OverBudgetError` before anything is downloaded past the budget. A fetch that downloads nothing is never refused. */
  async fetchWithinBudget(folders: Iterable<string> = [], options: { beside?: Iterable<string> } = {}): Promise<void> {
    const chosen = [...folders];
    const next = [...(options.beside ?? [])];
    const room = this.room();
    if (room !== null && this.checkout.budget !== null) {
      const needed = this.cost(chosen, { beside: next });
      if (needed > 0 && needed > room) throw new OverBudgetError({ needed, room, budget: this.checkout.budget });
    }
    await this.fetch(chosen, { beside: next });
  }

  /**
   * This listing after one task's changes, for the tasks of the shard that run later. It first takes in every
   * path a step named as it ran and the files listed under each, so a later task that names the same path is not
   * handed the commit's files again. Then a deleted file is no longer listed, and a written file is listed with
   * what it weighs on disk, where the task left it, when it sits under a listed folder, and it counts as named.
   */
  settled(changes: { written: Iterable<string>; deleted: Iterable<string> }): FileListing {
    const later = [...this.checkout.namedLater].filter(path => !this.answersFor(path));
    const named = new Set([...this.named, ...later]);
    const sizes = new Map(this.sizes);
    for (const [path, size] of this.checkout.listedLater) {
      if (later.some(folder => inside(path, folder))) sizes.set(path, size);
    }
    for (const path of changes.deleted) sizes.delete(path);
    for (const path of changes.written) {
      if (onDisk(this.repoRoot, path) && this.folders.some(folder => inside(path, folder))) {
        sizes.set(path, sizeOnDisk(this.repoRoot, path));
        named.add(path);
      }
    }
    return new FileListing(this.folders, sortedUnique(named), sortedSizes(sizes), this.checkout);
  }

  /**
   * What the shard's widenings added, in bytes, under each folder it listed. A supplied task budget records zero
   * transfer for already-acquired local input; an ordinary local listing without a budget has no transfer
   * measurement, and this is null.
   */
  downloaded(): Map<string, number> | null {
    if (this.checkout.widen === null && this.checkout.budget === null) return null;
    const weights = new Map<string, number>(this.checkout.folders.map(folder => [folder, 0] as const));
    for (const [path, size] of this.checkout.added) {
      const held = this.checkout.folders.find(folder => inside(path, folder));
      if (held !== undefined) weights.set(held, (weights.get(held) ?? 0) + size);
    }
    return weights;
  }
}
