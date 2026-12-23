/** Does a shard list the commit's files and sizes without downloading, and download only what a task reads, in one fetch? Real git, a real origin and real partial clones. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { OverBudgetError, TaskInputError } from "../src/declare-task-errors";
import { CommitCheckout, pathspecBatches, readCommitListing } from "../src/read-commit-listing";
import type { CommitListingRequest } from "../src/read-commit-listing";
import { createGitRunner, gitEnvironment } from "../src/run-git";
import type { GitCall, RunGit } from "../src/run-git";
import { buildOrigin, fullClone, git, lazyFetches, makeSandbox, originTrees, partialClone } from "./build-git-sandbox";
import type { GitSandbox } from "./build-git-sandbox";
import { makeCheckout, plantFiles, removeCheckouts } from "./make-checkout";

// Every file holds different bytes, and the sizes below are what git and GitHub must report.
const FILES = {
  "config/idhazh.json": "{}\n",
  "backend/app/task.py": "pass\n",
  "state/days/2026/09/01.csv": "aaaa\n",
  "state/days/2026/09/02.csv": "bbbbbb\n",
  "state/days/2026/10/01.csv": "cc\n",
  "state/listed/2026-09-01.txt": "first listed file\n",
  "state/listed/nested/2026-09-02.txt": "second listed file, nested\n",
  "state/listed/another.txt": "another blob\n",
  "state/compact/x/daily/2026/09/01.parquet": "day one packed\n",
  "state/compact/x/daily/2026/09/old/01.parquet": "an older layout\n",
  "state/compact/x/index/daily.json": '{"index":"daily"}\n',
};
const sizeOfFile = (path: keyof typeof FILES) => Buffer.byteLength(FILES[path]);
const LISTED_SIZES = {
  "state/listed/2026-09-01.txt": sizeOfFile("state/listed/2026-09-01.txt"),
  "state/listed/another.txt": sizeOfFile("state/listed/another.txt"),
  "state/listed/nested/2026-09-02.txt": sizeOfFile("state/listed/nested/2026-09-02.txt"),
};

let sandbox: GitSandbox;
let origin: string;
// A partial clone that only the tests which download nothing read, so they share it; a test that fetches has its own.
let readOnly: string;
beforeAll(async () => {
  sandbox = await makeSandbox();
  origin = buildOrigin(sandbox, FILES);
  readOnly = partialClone(sandbox, origin, "read-only", "config");
});
afterAll(removeCheckouts);

type Shard = { repo: string; checkout: CommitCheckout; trace: string; ran: string[][] };

let shardsMade = 0;
// A shard's checkout, driven through the real runner with every git command it runs kept and git's own trace on.
function aShard(repo: string): Shard {
  shardsMade += 1;
  const trace = `${repo}.${shardsMade}.trace`;
  const real = createGitRunner(repo, { env: { ...sandbox.env, GIT_TRACE: trace } });
  const ran: string[][] = [];
  const run: RunGit = (args: readonly string[], call?: GitCall) => { ran.push([...args]); return real(args, call); };
  return { repo, checkout: new CommitCheckout(run), trace, ran };
}
const aPartialShard = (name: string) => aShard(partialClone(sandbox, origin, name, "config"));
const aReadOnlyShard = () => aShard(readOnly);
const request = (shard: Shard, changes: Partial<CommitListingRequest>): CommitListingRequest => ({
  checkout: shard.checkout, repoRoot: shard.repo, folders: [], periodPaths: [], trees: originTrees(sandbox, origin).read, ...changes,
});
const treeId = (path: string) => git(sandbox, origin, "rev-parse", `HEAD:${path}`).trim();

describe("a listing from the commit", () => {
  test("is sized by git alone when the clone holds every file, and GitHub is never asked", async () => {
    const shard = aShard(fullClone(sandbox, origin, "full-sized"));
    const trees = originTrees(sandbox, origin);

    const listing = await readCommitListing(request(shard, { folders: ["state/listed"], periodPaths: ["state/listed"], trees: trees.read }));

    expect(Object.fromEntries(listing.sizes)).toEqual(LISTED_SIZES);
    expect(trees.asked).toEqual([]);
  });

  test("is read off the commit and not the checkout, so a file nobody committed is not listed", async () => {
    const shard = aShard(fullClone(sandbox, origin, "full-uncommitted"));
    await plantFiles(shard.repo, { "state/days/2026/09/never-committed.bin": "x".repeat(5000) });

    const listing = await readCommitListing(request(shard, { folders: ["state/days"], periodPaths: ["state/days/2026/09"] }));

    expect(Object.fromEntries(listing.sizes)).toEqual({
      "state/days/2026/09/01.csv": sizeOfFile("state/days/2026/09/01.csv"), "state/days/2026/09/02.csv": sizeOfFile("state/days/2026/09/02.csv"),
    });
  });

  test("sizes the blobs a partial clone never downloaded with one request per named parent tree, and downloads nothing", async () => {
    const shard = aReadOnlyShard();
    const trees = originTrees(sandbox, origin);

    expect((await shard.checkout.listFiles(["state/listed"])).map(entry => entry.size)).toEqual([null, null, null]);
    const listing = await readCommitListing(request(shard, { folders: ["state/listed"], periodPaths: ["state/listed"], trees: trees.read }));

    expect(trees.asked).toEqual([treeId("state/listed"), treeId("state/listed/nested")].sort());
    expect(Object.fromEntries(listing.sizes)).toEqual(LISTED_SIZES);
    expect(lazyFetches(shard.trace)).toBe(0);
    expect(existsSync(join(shard.repo, "state"))).toBe(false);
  });

  test("a listing GitHub cannot size is refused by name, so no task runs on it", async () => {
    const shard = aReadOnlyShard();
    const trees = originTrees(sandbox, origin, { dropSizes: true });

    const refused = await readCommitListing(request(shard, { folders: ["state/listed"], periodPaths: ["state/listed"], trees: trees.read })).catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(TaskInputError);
    expect((refused as Error).message).toContain("did not report a valid size");
    expect(existsSync(join(shard.repo, "state"))).toBe(false);
  });

  test("survives pathspec batches larger than the host's process limit", async () => {
    const first = "state/days/2026/09/01.csv";
    const second = "state/days/2026/09/02.csv";
    const long = (item: number) => `state/days/2026/09/run-${String(item).padStart(8, "0")}/${Array.from({ length: 12 }, () => "x".repeat(240)).join("/")}`;
    const paths = [first, ...Array.from({ length: 14 }, (_unused, item) => long(item)), second];
    const shard = aShard(fullClone(sandbox, origin, "full-batches"));

    expect(paths.join(" ").length).toBeGreaterThan(32_767);
    expect(pathspecBatches(paths).length).toBeGreaterThan(2);
    expect((await shard.checkout.listFiles(paths)).map(entry => [entry.path, entry.size])).toEqual([
      [first, sizeOfFile("state/days/2026/09/01.csv")], [second, sizeOfFile("state/days/2026/09/02.csv")],
    ]);
  });
});

describe("what a task downloads", () => {
  const days = { folders: ["state/days"], periodPaths: ["state/days/2026/09"] };

  test("nothing, when it decides from names: the files are never on disk and no download starts", async () => {
    const shard = aReadOnlyShard();

    const listing = await readCommitListing(request(shard, days));
    expect(listing.filesUnder("state/days/2026/09")).toEqual(["state/days/2026/09/01.csv", "state/days/2026/09/02.csv"]);
    expect(listing.holds("state/days/2026/09/01.csv")).toBe(true);
    expect(listing.sizeOf("state/days/2026/09/02.csv")).toBe(7);

    expect(lazyFetches(shard.trace)).toBe(0);
    expect(existsSync(join(shard.repo, "state"))).toBe(false);
    expect(Object.fromEntries(listing.downloaded() ?? [])).toEqual({ "state/days": 0 });
  });

  test("its folder, in one fetch, when it reads a file: the files arrive and are counted under the folder", async () => {
    const shard = aPartialShard("partial-fetch");
    const listing = await readCommitListing(request(shard, days));

    await listing.fetch(["state/days/2026/09"]);

    expect(lazyFetches(shard.trace)).toBe(1);
    expect(existsSync(join(shard.repo, "state", "days", "2026", "09", "01.csv"))).toBe(true);
    expect(existsSync(join(shard.repo, "state", "days", "2026", "10"))).toBe(false);
    expect(Object.fromEntries(listing.downloaded() ?? [])).toEqual({ "state/days": 12 });
    await listing.fetch(["state/days/2026/09"]);
    expect(lazyFetches(shard.trace)).toBe(1);
  });

  test("only the files beside a file, when it reads one: a folder below it is not brought", async () => {
    const shard = aPartialShard("partial-beside");
    const file = "state/compact/x/daily/2026/09/01.parquet";
    const listing = await readCommitListing(request(shard, {
      folders: ["state/compact/x"], periodPaths: [file, "state/compact/x/daily/2026/09/old", "state/compact/x/index/daily.json"],
    }));

    await listing.fetch([], { beside: [file] });

    expect(lazyFetches(shard.trace)).toBe(1);
    expect(existsSync(join(shard.repo, ...file.split("/")))).toBe(true);
    expect(existsSync(join(shard.repo, "state", "compact", "x", "daily", "2026", "09", "old"))).toBe(false);
    expect(existsSync(join(shard.repo, "state", "compact", "x", "index"))).toBe(false);
  });

  test("nothing at all past what is left of its budget: the fetch is refused before the checkout widens", async () => {
    const shard = aReadOnlyShard();
    const listing = await readCommitListing(request(shard, { ...days, budget: 11 }));

    const refused = await listing.fetchWithinBudget(["state/days/2026/09"]).catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(OverBudgetError);
    expect([(refused as OverBudgetError).needed, (refused as OverBudgetError).room]).toEqual([12, 11]);
    expect(lazyFetches(shard.trace)).toBe(0);
    expect(shard.ran.some(args => args[0] === "sparse-checkout")).toBe(false);
  });

  test("a period it names as it runs is listed from the same commit, sized by GitHub, and fetched in one download", async () => {
    const shard = aPartialShard("partial-named-later");
    const trees = originTrees(sandbox, origin);
    const listing = await readCommitListing(request(shard, { ...days, trees: trees.read }));
    const askedForSeptember = trees.asked.length;

    const named = await listing.name(["state/days/2026/10"]);

    expect(trees.asked.slice(askedForSeptember)).toEqual([treeId("state/days/2026/10")]);
    expect(named.sizeOf("state/days/2026/10/01.csv")).toBe(3);
    expect(listing.listed().has("state/days/2026/10/01.csv")).toBe(true);
    await named.fetch(["state/days/2026/10"]);
    expect(lazyFetches(shard.trace)).toBe(1);
    expect(existsSync(join(shard.repo, "state", "days", "2026", "10", "01.csv"))).toBe(true);
  });
});

describe("a shard whose folders are partly local input", () => {
  test("never lets a local folder enter a git command, and weighs it from disk", async () => {
    const shard = aPartialShard("partial-mixed");
    await plantFiles(shard.repo, { "state/local/2026/09/01/a.txt": "local bytes", "state/local/2026/09/01/b.txt": "more" });

    const listing = await readCommitListing(request(shard, {
      folders: ["state/days", "state/local"], periodPaths: ["state/days/2026/09", "state/local/2026/09/01"], localFolders: ["state/local"],
    }));
    await listing.fetch(["state/local/2026/09/01"]);

    expect(Object.fromEntries(listing.sizes)).toEqual({
      "state/days/2026/09/01.csv": 5, "state/days/2026/09/02.csv": 7, "state/local/2026/09/01/a.txt": 11, "state/local/2026/09/01/b.txt": 4,
    });
    expect(shard.ran.flat().some(argument => argument.includes("state/local"))).toBe(false);
    expect(shard.ran.some(args => args[0] === "sparse-checkout")).toBe(false);
    const named = await listing.name(["state/local/2026/09/02", "state/days/2026/10"]);
    expect(named.sizeOf("state/days/2026/10/01.csv")).toBe(3);
  });

  test("is a plain local listing when every folder is local, and git is never run", async () => {
    const shard = aShard(await makeCheckout({ "state/local/2026/09/01/a.txt": "local bytes" }));

    const listing = await readCommitListing(request(shard, {
      folders: ["state/local"], periodPaths: ["state/local/2026/09/01"], localFolders: ["state/local"], budget: 10,
    }));

    expect(Object.fromEntries(listing.sizes)).toEqual({ "state/local/2026/09/01/a.txt": 11 });
    expect(shard.ran).toEqual([]);
    expect(listing.room()).toBe(10);
  });

  test("a local folder the listing does not declare is refused", async () => {
    const shard = aReadOnlyShard();

    await expect(readCommitListing(request(shard, { folders: ["state/days"], localFolders: ["state/local"] }))).rejects.toThrow("declared in the listing");
  });
});

describe("the git commands a shard runs", () => {
  test("name the folders the commit holds, without listing their children", async () => {
    const shard = aReadOnlyShard();

    expect([...await shard.checkout.committedFolders(["state/days", "state/not-yet", "state/listed/"])].sort()).toEqual(["state/days", "state/listed"]);
  });

  test("name the tree ids at paths, and `.` is the commit's own tree", async () => {
    const shard = aReadOnlyShard();

    const found = await shard.checkout.treeIds([".", "state/days", "state/missing", "state/days/2026/09/01.csv"]);

    expect(Object.fromEntries(found)).toEqual({ ".": git(sandbox, origin, "rev-parse", "HEAD^{tree}").trim(), "state/days": treeId("state/days") });
  });

  test("refuse a widening entry that holds a line break", async () => {
    const shard = aReadOnlyShard();

    await expect(shard.checkout.widen(["state/days\nstate/other"])).rejects.toBeInstanceOf(TaskInputError);
    expect(shard.ran.some(args => args[0] === "sparse-checkout")).toBe(false);
  });

  test("keep the ignored scratch folder when the cone changes, which git would otherwise delete", async () => {
    const shard = aPartialShard("keeps-scratch");
    await plantFiles(shard.repo, { ".git/info/exclude": "backend/var/\n", "backend/var/gardener/record.json": "{}\n" });

    await shard.checkout.widen(["state/days"]);

    expect(existsSync(join(shard.repo, "state/days/2026/09/01.csv"))).toBe(true);
    expect(existsSync(join(shard.repo, "backend/var/gardener/record.json"))).toBe(true);
  });

  test("run with lazy fetching off, except the one call that fetches", () => {
    const base = { PATH: "p", GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "index.sparse", GIT_DIR: "elsewhere", GIT_INDEX_FILE: "other", GIT_WORK_TREE: "w", GIT_NO_LAZY_FETCH: "0" };

    const closed = gitEnvironment(base, false);
    const fetching = gitEnvironment(base, true);

    expect(closed.GIT_NO_LAZY_FETCH).toBe("1");
    expect("GIT_NO_LAZY_FETCH" in fetching).toBe(false);
    for (const environment of [closed, fetching]) {
      expect(environment.GIT_LITERAL_PATHSPECS).toBe("1");
      expect(environment.GIT_TERMINAL_PROMPT).toBe("0");
      expect(environment.GIT_CONFIG_COUNT).toBe("1");
      expect(environment.PATH).toBe("p");
      for (const redirecting of ["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE"]) expect(redirecting in environment).toBe(false);
    }
  });
});
