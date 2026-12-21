/** Does a shard size files it never downloaded with one request per parent tree, and refuse every answer that is not the complete tree? */
import { describe, expect, test } from "bun:test";
import { TaskInputError } from "../src/declare-task-errors";
import { parseTree, sizesFromGithub, sizesOf } from "../src/size-listed-files";
import type { TreeEntry } from "../src/size-listed-files";

const TREE_A = "a".repeat(40);
const TREE_B = "b".repeat(40);
const blob = (digit: string) => digit.repeat(40);

// What GitHub answers for one tree, recorded as the literal it is: only blobs carry a size.
const reply = (sha: string, tree: unknown[], changes: Record<string, unknown> = {}) => ({ sha, tree, truncated: false, ...changes });
const aBlob = (digit: string, path: string, size: unknown = 10) => ({ mode: "100644", type: "blob", sha: blob(digit), path, size });

function recordedReader(replies: Record<string, unknown>) {
  const asked: string[] = [];
  return { asked, read: async (treeId: string) => { asked.push(treeId); return replies[treeId]; } };
}

describe("what git printed", () => {
  test("names every blob with its size, and a blob the clone never downloaded with none", () => {
    const printed = [
      `100644 blob ${blob("1")}      12\tstate/days/2026/09/01.csv`,
      `100644 blob ${blob("2")}       -\tstate/days/odd-size.csv`,
      `100644 blob ${blob("3")}     BAD\tstate/days/2026/09/02.csv`,
      `160000 commit ${blob("4")}       -\tvendor/submodule`,
      `100644 blob ${blob("5")}       0\tstate/days/with space/x y.csv`,
    ].map(record => `${record}\0`).join("");

    expect(parseTree(printed)).toEqual([
      { path: "state/days/2026/09/01.csv", blob: blob("1"), size: 12 },
      { path: "state/days/odd-size.csv", blob: blob("2"), size: null },
      { path: "state/days/2026/09/02.csv", blob: blob("3"), size: null },
      { path: "state/days/with space/x y.csv", blob: blob("5"), size: 0 },
    ]);
    expect(parseTree("")).toEqual([]);
  });

  test("an entry it cannot read is refused without quoting it", () => {
    expect(() => parseTree("not a tree entry\0")).toThrow(TaskInputError);
    expect(() => parseTree(`100644 blob ${blob("1")}\tstate/x\0`)).toThrow("cannot read");
  });
});

describe("sizing from GitHub", () => {
  const unsized = (path: string, digit: string): TreeEntry => ({ path, blob: blob(digit), size: null });

  test("asks once for each parent tree, in sorted order, and matches sizes by blob id", async () => {
    const reader = recordedReader({
      [TREE_A]: reply(TREE_A, [aBlob("1", "2026-09-01.txt", 20), aBlob("9", "another.txt", 99), { type: "tree", sha: blob("8"), path: "nested" }]),
      [TREE_B]: reply(TREE_B, [aBlob("2", "2026-09-02.txt", 30)]),
    });
    const entries = [unsized("state/listed/nested/2026-09-02.txt", "2"), unsized("state/listed/2026-09-01.txt", "1")];

    const sizes = await sizesFromGithub(reader.read, entries, new Map([["state/listed", TREE_A], ["state/listed/nested", TREE_B]]));

    expect(reader.asked).toEqual([TREE_A, TREE_B]);
    expect(Object.fromEntries(sizes)).toEqual({ [blob("1")]: 20, [blob("2")]: 30 });
  });

  test("a file at the top of the repository is sized from the commit's own tree", async () => {
    const reader = recordedReader({ [TREE_A]: reply(TREE_A, [aBlob("1", "top.txt", 5)]) });

    const sizes = await sizesFromGithub(reader.read, [unsized("top.txt", "1")], new Map([[".", TREE_A]]));

    expect(sizes.get(blob("1"))).toBe(5);
  });

  test.each([
    ["no tree id for the parent", new Map<string, string>(), {}, "has no valid Git tree id"],
    ["a tree id that is not an object id", new Map([["state/x", "not-an-id"]]), {}, "has no valid Git tree id"],
    ["a reply for another tree", new Map([["state/x", TREE_A]]), reply(TREE_B, []), "did not return the complete tree"],
    ["a truncated tree", new Map([["state/x", TREE_A]]), reply(TREE_A, [], { truncated: true }), "did not return the complete tree"],
    ["a reply with no tree list", new Map([["state/x", TREE_A]]), { sha: TREE_A, truncated: false }, "did not return the complete tree"],
    ["an entry that is not an object", new Map([["state/x", TREE_A]]), reply(TREE_A, ["nope"]), "an invalid entry"],
    ["a blob with no size", new Map([["state/x", TREE_A]]), reply(TREE_A, [{ mode: "100644", type: "blob", sha: blob("1"), path: "a.txt" }]), "did not report a valid size"],
    ["a blob with a negative size", new Map([["state/x", TREE_A]]), reply(TREE_A, [aBlob("1", "a.txt", -1)]), "did not report a valid size"],
    ["a blob whose size is text", new Map([["state/x", TREE_A]]), reply(TREE_A, [aBlob("1", "a.txt", "10")]), "did not report a valid size"],
    ["a blob whose size is a fraction", new Map([["state/x", TREE_A]]), reply(TREE_A, [aBlob("1", "a.txt", 1.5)]), "did not report a valid size"],
  ])("refuses %s", async (_label, parents, answer, message) => {
    const reader = recordedReader({ [TREE_A]: answer, [TREE_B]: answer });

    const refused = await sizesFromGithub(reader.read, [unsized("state/x/a.txt", "1")], parents).then(() => null, (error: unknown) => error);

    expect(refused).toBeInstanceOf(TaskInputError);
    expect((refused as Error).message).toContain(message);
  });
});

describe("a file's size", () => {
  test("is git's where it printed one, else GitHub's for the file's blob, else a refusal by name", () => {
    const entries: TreeEntry[] = [{ path: "a.csv", blob: blob("1"), size: 12 }, { path: "b.csv", blob: blob("2"), size: null }];

    expect(Object.fromEntries(sizesOf(entries, new Map([[blob("2"), 34], [blob("1"), 999]])))).toEqual({ "a.csv": 12, "b.csv": 34 });
    expect(() => sizesOf(entries, new Map())).toThrow(/b\.csv has no size: this clone never downloaded blob/);
  });
});
