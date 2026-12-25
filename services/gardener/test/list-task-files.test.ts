/** Does a listing answer only for what it was given, weigh each file, and refuse to read an absent one? */
import { afterAll, describe, expect, test } from "bun:test";
import { symlink } from "node:fs/promises";
import { join } from "node:path";
import { FileNotFetchedError, OverBudgetError, PathNotNamedError, TaskInputError } from "../src/declare-task-errors";
import { FileListing } from "../src/list-task-files";
import type { Widen } from "../src/list-task-files";
import type { TreeEntry } from "../src/size-listed-files";
import { makeCheckout, plantFiles, removeCheckouts } from "./make-checkout";

afterAll(removeCheckouts);

const FILES = {
  "state/days/2026/09/01.csv": "a",
  "state/days/2026/09/02.csv": "bb",
  "state/traces/2026/09/01/0001-0.jsonl": "ccc",
  "state/other/x.csv": "dddd",
};
const aCheckout = () => makeCheckout(FILES);
const diskListing = async (root: string, folders: string[]) => FileListing.fromDisk(root, folders, { paths: folders });
const sizes = (listing: FileListing) => Object.fromEntries(listing.sizes);
const blob = (digit: string) => digit.repeat(40);
const entry = (path: string, size: number | null, digit = "1"): TreeEntry => ({ path, blob: blob(digit), size });
const noWiden: Widen = async () => {};

async function expectRefusal(action: () => unknown, kind: new (...args: never[]) => Error, text: string | RegExp): Promise<Error> {
  const refused = await Promise.resolve().then(action).then(() => null, (error: unknown) => error);
  expect(refused).toBeInstanceOf(kind);
  const message = (refused as Error).message;
  if (typeof text === "string") expect(message).toContain(text);
  else expect(message).toMatch(text);
  return refused as Error;
}

describe("a listing read off the disk", () => {
  test("names every file under the named folders with its size, and nothing was downloaded to read it", async () => {
    const root = await aCheckout();
    const listing = await diskListing(root, ["state/days", "state/traces/"]);

    expect(sizes(listing)).toEqual({
      "state/days/2026/09/01.csv": 1, "state/days/2026/09/02.csv": 2, "state/traces/2026/09/01/0001-0.jsonl": 3,
    });
    expect(listing.filesUnder("state/days")).toEqual(["state/days/2026/09/01.csv", "state/days/2026/09/02.csv"]);
    expect(listing.filesUnder("state/traces/")).toEqual(["state/traces/2026/09/01/0001-0.jsonl"]);
    expect(listing.sizeOf("state/days/2026/09/02.csv")).toBe(2);
    expect(listing.downloaded()).toBeNull();
  });

  test("already-acquired periods record zero transfer and spend none of the budget", async () => {
    const root = await aCheckout();
    const listing = await FileListing.fromDisk(root, ["state/traces"], { paths: ["state/traces/2026/09/01"], budget: 1 });

    expect(listing.cost(["state/traces/2026/09/01"])).toBe(0);
    expect(listing.lacking(["state/traces/2026/09/01"]).size).toBe(0);
    await listing.fetchWithinBudget(["state/traces/2026/09/01"]);
    expect(Object.fromEntries(listing.downloaded() ?? [])).toEqual({ "state/traces": 0 });
    expect(listing.room()).toBe(1);
  });

  test("answers to no budget when it has none", async () => {
    const listing = await diskListing(await aCheckout(), ["state/days"]);

    expect([listing.budget, listing.room()]).toEqual([null, null]);
    await listing.fetchWithinBudget(["state/days/2026/09"]);
  });

  test("refuses a parent that is not a directory instead of reporting empty", async () => {
    const root = await makeCheckout({ "state/unsafe": "not a directory" });

    await expectRefusal(() => FileListing.fromDisk(root, ["state/unsafe"], { paths: ["state/unsafe/2026/09/01"] }), TaskInputError, "parent that is not a directory");
  });

  test.each([["a path that climbs out", "state/days/../other"], ["an absolute path", "/state/days"], ["a backslash path", "state\\days"]])(
    "refuses %s as a named path", async (_label, path) => {
      const root = await aCheckout();

      await expectRefusal(() => FileListing.fromDisk(root, ["state/days"], { paths: [path] }), TaskInputError, "");
    },
  );

  test("refuses a link, so a listing never weighs or deletes what lies outside the checkout", async () => {
    const root = await aCheckout();
    const outside = await makeCheckout({ "secret.txt": "outside" });
    // A junction needs no privilege on Windows, and is an ordinary link elsewhere.
    await symlink(outside, join(root, "state", "days", "2026", "linked"), "junction");

    await expectRefusal(() => FileListing.fromDisk(root, ["state/days"], { paths: ["state/days/2026/linked"] }), TaskInputError, "linked");
    await expectRefusal(() => FileListing.fromDisk(root, ["state/days"], { paths: ["state/days/2026"] }), TaskInputError, "linked member");
    await expectRefusal(() => FileListing.fromDisk(root, ["state/days"], { paths: ["state/days/2026/linked/secret.txt"] }), TaskInputError, "linked ancestor");
  });
});

describe("a listing built from named files alone", () => {
  test("ignores unlisted neighbours and refuses a file outside its folders", async () => {
    const root = await aCheckout();
    const listing = await FileListing.fromPaths(root, ["state/days/2026/09/01.csv"], { folders: ["state/days"] });

    expect(sizes(listing)).toEqual({ "state/days/2026/09/01.csv": 1 });
    expect(listing.namedFiles("state/days")).toEqual(["state/days/2026/09/01.csv"]);
    await expectRefusal(() => FileListing.fromPaths(root, ["state/other/x.csv"], { folders: ["state/days"] }), TaskInputError, "outside");
  });

  test("refuses a sibling nobody named by name, and never answers that the commit does not hold it", async () => {
    const root = await aCheckout();
    const listing = (await FileListing.fromPaths(root, ["state/days/2026/09/01.csv"], { folders: ["state/days"] })).within(["state/days"]);

    for (const ask of [
      () => listing.holds("state/days/2026/09/02.csv"),
      () => listing.sizeOf("state/days/2026/09/02.csv"),
      () => listing.fetch([], { beside: ["state/days/2026/09/02.csv"] }),
    ]) {
      const refused = await expectRefusal(ask, PathNotNamedError, "state/days/2026/09/02.csv is under state/days");
      expect(refused.message).toContain("The nearest path a step named is state/days/2026/09/01.csv");
      expect(refused).not.toBeInstanceOf(TaskInputError);
    }
  });

  test("cannot name more, because it has no lister", async () => {
    const root = await aCheckout();
    const listing = await FileListing.fromPaths(root, ["state/days/2026/09/01.csv"], { folders: ["state/days"] });

    await expectRefusal(() => listing.name(["state/days/2026/10"]), TaskInputError, /^state\/days\/2026\/10 cannot be named now/);
  });

  test("lists a file an earlier task wrote as named, and still not what nobody named", async () => {
    const root = await aCheckout();
    const listing = await FileListing.fromPaths(root, ["state/days/2026/09/01.csv"], { folders: ["state/days"] });
    await plantFiles(root, { "state/days/2026/09/03.csv": "eeeee" });

    const later = listing.settled({ written: ["state/days/2026/09/03.csv"], deleted: [] });

    expect(later.sizeOf("state/days/2026/09/03.csv")).toBe(5);
    await expectRefusal(() => later.holds("state/days/2026/09/02.csv"), PathNotNamedError, /^state\/days\/2026\/09\/02\.csv /);
  });
});

describe("what a listing answers for", () => {
  test("a named period answers for every file in it, and a period beside it is refused", async () => {
    const listing = await FileListing.fromDisk(await aCheckout(), ["state/traces"], { paths: ["state/traces/2026/09/01"] });

    expect(listing.holds("state/traces/2026/09/01/0001-0.jsonl")).toBe(true);
    // A step looked in the named day, so a file it lacks is not held.
    expect(listing.holds("state/traces/2026/09/01/0002-0.jsonl")).toBe(false);
    await listing.fetch(["state/traces/2026/09"]);
    await expectRefusal(
      () => listing.fetch(["state/traces/2026/09/02"]), PathNotNamedError,
      /^state\/traces\/2026\/09\/02 is under state\/traces, .* The nearest path a step named is state\/traces\/2026\/09\/01\. /,
    );
  });

  test("files under a folder no step named is refused by name, as holds is", async () => {
    const listing = await FileListing.fromPaths(await aCheckout(), ["state/days/2026/09/01.csv"], { folders: ["state/days"] });

    for (const folder of ["state/days", "state/days/2026/10"]) {
      const refused = await expectRefusal(() => listing.filesUnder(folder), PathNotNamedError, `${folder} is not a path a step named, nor inside one`);
      expect(refused.message).toContain("The nearest path a step named is state/days/2026/09/01.csv");
    }
    await expectRefusal(() => listing.holds("state/days/2026/09/02.csv"), PathNotNamedError, "");
  });

  test("a named folder answers whole, and namedFiles walks only the named periods", async () => {
    const root = await aCheckout();
    await plantFiles(root, { "state/traces/2026/09/02/0002-0.jsonl": "e" });
    const listing = await FileListing.fromDisk(root, ["state/traces"], { paths: ["state/traces/2026/09/01"] });

    expect(listing.filesUnder("state/traces/2026/09/01")).toEqual(["state/traces/2026/09/01/0001-0.jsonl"]);
    expect(listing.namedFiles("state/traces")).toEqual(["state/traces/2026/09/01/0001-0.jsonl"]);
    await expectRefusal(() => listing.filesUnder("state/traces"), PathNotNamedError, "");
  });

  test("says whether it saw any of a path where a walk would be refused", async () => {
    const root = await aCheckout();
    const listing = await FileListing.fromDisk(root, ["state/days", "state/traces"], { paths: ["state/traces/2026/09/01"] });

    expect(listing.sawAnyOf("state/traces")).toBe(true);
    expect(listing.sawAnyOf("state/traces/2026/09/01/0001-0.jsonl")).toBe(true);
    expect(listing.sawAnyOf("state/traces/2026/09/02")).toBe(false);
    expect(listing.sawAnyOf("state/days")).toBe(false);
    await expectRefusal(() => listing.namedFiles("state/days"), PathNotNamedError, "");
    await expectRefusal(() => listing.sawAnyOf("state/other"), TaskInputError, "is not under a folder this task owns or reads");
  });

  test("a folder the task did not declare is refused and never read as empty", async () => {
    const listing = await diskListing(await aCheckout(), ["state/days", "state/other"]);
    const task = listing.within(["state/days"]);

    for (const ask of [() => task.filesUnder("state/other"), () => task.holds("state/other/x.csv"), () => task.sizeOf("state/other/x.csv"), () => task.fetch(["state/other"])]) {
      await expectRefusal(ask, TaskInputError, "owns or reads");
    }
    await expectRefusal(() => listing.within(["state/traces"]), TaskInputError, "owns or reads");
  });

  test("a declared folder the commit does not hold answers empty", async () => {
    const listing = await diskListing(await aCheckout(), ["state/days", "state/not-yet"]);

    expect(listing.filesUnder("state/not-yet")).toEqual([]);
    expect(listing.holds("state/not-yet/2026-09.csv")).toBe(false);
    await listing.fetch(["state/not-yet"]);
  });
});

describe("a step that names a period as it runs", () => {
  test("is answered for it, and the listing it was handed is unchanged", async () => {
    const root = await aCheckout();
    await plantFiles(root, { "state/days/2026/10/01.csv": "eeeee" });
    const listing = await FileListing.fromDisk(root, ["state/days"], { paths: ["state/days/2026/09"] });

    const named = await listing.name(["state/days/2026/10", "state/days/2026/09/01.csv"]);

    expect(named.filesUnder("state/days/2026/10")).toEqual(["state/days/2026/10/01.csv"]);
    expect(named.sizeOf("state/days/2026/10/01.csv")).toBe(5);
    expect(await named.name(["state/days/2026/10/01.csv"])).toBe(named);
    await expectRefusal(() => listing.holds("state/days/2026/10/01.csv"), PathNotNamedError, "");
    const everything = ["state/days/2026/09/01.csv", "state/days/2026/09/02.csv", "state/days/2026/10/01.csv"];
    expect([...listing.listed()].sort()).toEqual(everything);
    expect([...named.listed()].sort()).toEqual(everything);
    await expectRefusal(() => named.name(["state/other"]), TaskInputError, "owns or reads");
  });

  test("is never handed back a file an earlier task deleted", async () => {
    // The file is still on disk, so a second walk of October would list it again.
    const root = await aCheckout();
    await plantFiles(root, { "state/days/2026/10/01.csv": "eeeee" });
    const shard = await FileListing.fromDisk(root, ["state/days"], { paths: ["state/days/2026/09"] });
    await shard.within(["state/days"]).name(["state/days/2026/10"]);

    const later = shard.settled({ written: [], deleted: ["state/days/2026/10/01.csv"] });

    expect(later.answersFor("state/days/2026/10")).toBe(true);
    expect(await later.name(["state/days/2026/10"])).toBe(later);
    expect(later.holds("state/days/2026/10/01.csv")).toBe(false);
    expect(shard.listed().has("state/days/2026/10/01.csv")).toBe(true);
  });

  test("a later task sees what an earlier one deleted and wrote", async () => {
    const root = await aCheckout();
    const listing = await diskListing(root, ["state/days"]);
    await plantFiles(root, { "state/days/2026/09/03.csv": "eeeee", "state/other/y.csv": "f" });

    const later = listing.settled({ written: ["state/days/2026/09/03.csv", "state/other/y.csv"], deleted: ["state/days/2026/09/01.csv"] });

    expect(later.filesUnder("state/days")).toEqual(["state/days/2026/09/02.csv", "state/days/2026/09/03.csv"]);
    expect(later.sizeOf("state/days/2026/09/03.csv")).toBe(5);
    expect(listing.holds("state/days/2026/09/01.csv")).toBe(true);
  });
});

describe("a listing of what a commit holds", () => {
  const folder = ["state/days"];

  test("answers for the paths git was asked about", async () => {
    const listing = FileListing.fromCommit({
      repoRoot: await makeCheckout(), folders: folder, entries: [entry("state/days/2026/09/01.csv", 12)], githubSizes: new Map(),
      paths: ["state/days/2026/09/01.csv", "state/days/2026/09/02.csv"], widen: noWiden,
    });

    expect(listing.holds("state/days/2026/09/01.csv")).toBe(true);
    // A named file the commit lacks.
    expect(listing.holds("state/days/2026/09/02.csv")).toBe(false);
    const refused = await expectRefusal(() => listing.sizeOf("state/days/2026/10/01.csv"), PathNotNamedError, "");
    expect(refused.message).toContain("The nearest paths a step named run from state/days/2026/09/01.csv to state/days/2026/09/02.csv (2 paths)");
  });

  test("takes the size GitHub gave a blob git never sized, or refuses the file by name", async () => {
    const entries = [entry("state/days/2026/09/01.csv", 12), entry("state/days/2026/09/02.csv", null, "2"), entry("state/elsewhere/x.csv", null, "3")];
    const build = (githubSizes: Map<string, number>) => () => FileListing.fromCommit({
      repoRoot: "unused", folders: folder, entries, githubSizes, paths: ["state/days/2026/09"], widen: noWiden,
    });

    expect(sizes(build(new Map([[blob("2"), 34]]))())).toEqual({ "state/days/2026/09/01.csv": 12, "state/days/2026/09/02.csv": 34 });
    await expectRefusal(build(new Map()), TaskInputError, /state\/days\/2026\/09\/02\.csv has no size/);
  });

  test("a file the commit holds and the checkout lacks is never read as absent", async () => {
    // A widening that brings nothing leaves the file absent, and the read fails by name.
    const asked: (readonly string[])[] = [];
    const listing = FileListing.fromCommit({
      repoRoot: await makeCheckout(), folders: folder, entries: [entry("state/days/2026/09/01.csv", 12)], githubSizes: new Map(),
      paths: ["state/days/2026/09"], widen: async entries => { asked.push(entries); },
    });

    await expectRefusal(() => listing.fetch(["state/days/2026/09"]), FileNotFetchedError, /state\/days\/2026\/09\/01\.csv/);
    expect(asked).toEqual([["state/days/2026/09"]]);
    expect(Object.fromEntries(listing.downloaded() ?? [])).toEqual({ "state/days": 0 });
  });

  test("a file entry brings only the files beside it", async () => {
    const listing = FileListing.fromCommit({
      repoRoot: await makeCheckout(), folders: ["state/compact/x"],
      entries: [
        entry("state/compact/x/daily/2026/09/01.parquet", 5), entry("state/compact/x/daily/2026/09/old/01.parquet", 7, "2"),
        entry("state/compact/x/index/daily.json", 9, "3"),
      ],
      githubSizes: new Map(),
      paths: ["state/compact/x/daily/2026/09/01.parquet", "state/compact/x/daily/2026/09/old", "state/compact/x/index/daily.json"],
      widen: noWiden,
    });

    // The one file beside it: the folder below it is not brought.
    await expectRefusal(() => listing.fetch([], { beside: ["state/compact/x/daily/2026/09/01.parquet"] }), FileNotFetchedError, "(1 such files)");
  });

  test("a folder whose files are on disk is not widened for", async () => {
    // Only the entries that bring an absent file reach the checkout, in one call.
    const root = await makeCheckout({ "state/days/2026/09/01.csv": "a" });
    const asked: (readonly string[])[] = [];
    const listing = FileListing.fromCommit({
      repoRoot: root, folders: ["state/days", "state/lacking"],
      entries: [entry("state/days/2026/09/01.csv", 1), entry("state/lacking/2026-09.csv", 5, "2")], githubSizes: new Map(),
      paths: ["state/days/2026/09", "state/lacking/2026-09.csv"], widen: async entries => { asked.push(entries); },
    });

    await expectRefusal(() => listing.fetch(["state/days", "state/lacking"]), FileNotFetchedError, "");
    expect(asked).toEqual([["state/lacking"]]);
  });

  test("names a period as it runs through the builder's lister, and records what the lister found for the shard", async () => {
    const root = await makeCheckout();
    const asked: (readonly string[])[] = [];
    const listing = FileListing.fromCommit({
      repoRoot: root, folders: folder, entries: [entry("state/days/2026/09/01.csv", 1)], githubSizes: new Map(), paths: ["state/days/2026/09"],
      widen: noWiden, lister: async paths => { asked.push(paths); return new Map([["state/days/2026/10/01.csv", 7]]); },
    });

    const named = await listing.name(["state/days/2026/10", "state/days/2026/10/02"]);

    expect(asked).toEqual([["state/days/2026/10"]]);
    expect(named.sizeOf("state/days/2026/10/01.csv")).toBe(7);
    expect(listing.listed().has("state/days/2026/10/01.csv")).toBe(true);
  });
});

describe("what a fetch would download, held to the shard's budget", () => {
  // Two days the commit holds and the checkout lacks, 12 and 30 bytes.
  const budgeted = async (widen: Widen, budget: number, root?: string) => FileListing.fromCommit({
    repoRoot: root ?? await makeCheckout(), folders: ["state/days"],
    entries: [entry("state/days/2026/09/01.csv", 12), entry("state/days/2026/09/02.csv", 30, "2")], githubSizes: new Map(),
    paths: ["state/days/2026/09"], widen, budget,
  });

  test("costs each listed file it brings once and nothing already on disk", async () => {
    const root = await makeCheckout();
    const listing = await budgeted(noWiden, 100, root);

    expect(listing.cost(["state/days/2026/09"], { beside: ["state/days/2026/09/01.csv"] })).toBe(42);
    await plantFiles(root, { "state/days/2026/09/02.csv": "x".repeat(30) });
    expect(listing.cost(["state/days/2026/09"])).toBe(12);
    expect(listing.room()).toBe(100);
  });

  test("a fetch past what is left is refused before the checkout widens, by an error of its own", async () => {
    const asked: (readonly string[])[] = [];
    const listing = await budgeted(async entries => { asked.push(entries); }, 41);

    const refused = await expectRefusal(() => listing.fetchWithinBudget(["state/days/2026/09"]), OverBudgetError, "");

    expect([(refused as OverBudgetError).needed, (refused as OverBudgetError).room, (refused as OverBudgetError).budget]).toEqual([42, 41, 41]);
    expect(refused).not.toBeInstanceOf(TaskInputError);
    expect(asked).toEqual([]);
    expect(Object.fromEntries(listing.downloaded() ?? [])).toEqual({ "state/days": 0 });
  });

  test("a fetch of exactly what is left goes ahead", async () => {
    const asked: (readonly string[])[] = [];
    const listing = await budgeted(async entries => { asked.push(entries); }, 42);

    // The widening is asked for; it brings nothing here, so the read then fails by name.
    await expectRefusal(() => listing.fetchWithinBudget(["state/days/2026/09"]), FileNotFetchedError, "");
    expect(asked).toEqual([["state/days/2026/09"]]);
  });

  test("what the widening brought is counted against the budget and under the folder it came for", async () => {
    const root = await makeCheckout();
    const listing = await budgeted(async () => { await plantFiles(root, { "state/days/2026/09/01.csv": "x".repeat(12), "state/days/2026/09/02.csv": "y".repeat(30) }); }, 100, root);

    await listing.fetchWithinBudget(["state/days/2026/09"]);

    expect(listing.room()).toBe(58);
    expect(Object.fromEntries(listing.downloaded() ?? [])).toEqual({ "state/days": 42 });
  });
});
