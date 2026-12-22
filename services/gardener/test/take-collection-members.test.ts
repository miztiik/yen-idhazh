/** Does one pass delete only what the window holds, stop at its ceiling, and survive being cut short? */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, statSync } from "node:fs";
import { mkdir, readFile, unlink } from "node:fs/promises";
import { basename, join } from "node:path";
import { GithubApiError, TaskInputError } from "../src/declare-task-errors";
import { PruneInterruptedError, passHasMoreToDo } from "../src/declare-task-pass";
import { readMemberId } from "../src/read-member-id";
import { createAgeWindow, createMemberWindow, refuseByName, takeMembers } from "../src/take-collection-members";
import type { Collection, Member, MemberWindow } from "../src/take-collection-members";
import { makeCheckout, removeCheckouts } from "./make-checkout";
import { dataOf, recordGardenerEvents } from "./record-gardener-events";

afterAll(removeCheckouts);

// Seven days, spanning a month end so a boundary off by one lands on a real neighbour rather than on nothing.
const DAYS = ["2026-07-29", "2026-07-30", "2026-07-31", "2026-08-01", "2026-08-02", "2026-08-03", "2026-08-04"] as const;
// Three members on one day, then two on the next.
const WALK = ["2026-07-29-a", "2026-07-29-b", "2026-07-29-c", "2026-07-30-a", "2026-07-30-b"] as const;

const pathOf = (root: string, name: string) => join(root, `${name}.txt`);
const isFile = (path: string) => existsSync(path) && statSync(path).isFile();
// Which of these members the collection still holds, counting files and not folders: a folder that survives a
// failed delete is not a member that survived it.
const held = (root: string, names: readonly string[]) => names.filter(name => isFile(pathOf(root, name)));

// One real file per member, and the three callables that list, read and delete them. The listing is a
// generator over the names the test planted, so the pass walks it and never holds it.
function collectionOf(root: string, names: readonly string[], changes: Partial<Collection<string>> = {}): Collection<string> {
  return {
    name: "files",
    listing: function* () { for (const name of names) if (existsSync(pathOf(root, name))) yield pathOf(root, name); },
    describe: path => {
      const stem = basename(path, ".txt");
      return { id: stem, day: stem.slice(0, 10), size_bytes: statSync(path).size, label: `${stem}.txt` };
    },
    remove: path => unlink(path),
    ...changes,
  };
}
async function plantedCollection(names: readonly string[] = DAYS, changes: Partial<Collection<string>> = {}) {
  const root = await makeCheckout(Object.fromEntries(names.map((name, index) => [`${name}.txt`, "x".repeat(index + 1)])));
  return { root, collection: collectionOf(root, names, changes) };
}
// The member becomes a folder, so a delete of it fails for real on the real file system.
async function makeUndeletable(root: string, name: string) {
  await unlink(pathOf(root, name));
  await mkdir(pathOf(root, name));
}
const take = (collection: Collection<string>, options: { window: MemberWindow; ceiling: number | null; dryRun?: boolean; mark?: string }) => {
  const recorder = recordGardenerEvents();
  return { recorder, done: takeMembers(collection, { ...options, emit: recorder.emit }) };
};
const live = { dryRun: false };

describe("the window", () => {
  test("holds both its ends and everything between, and nothing either side", () => {
    const window = createMemberWindow({ since: DAYS[2] ?? "", until: DAYS[4] ?? "" });

    expect(DAYS.filter(window.holds)).toEqual([DAYS[2], DAYS[3], DAYS[4]]);
  });

  test("an age window has no lower end, and holds the line it draws", () => {
    const window = createAgeWindow({ today: "2026-09-17", days: 30 });

    expect(window.since).toBeNull();
    expect(window.until).toBe("2026-08-18");
    expect([window.holds("2026-08-18"), window.holds("1999-01-01"), window.holds("2026-08-19")]).toEqual([true, true, false]);
  });

  test.each(["2026-8-4", "20260804", "yesterday", "2026-13-01", "2026-02-30"])("a day that is not a day, %j, is refused", value => {
    expect(() => createMemberWindow({ until: value })).toThrow("YYYY-MM-DD");
  });

  test("a window with neither end, a backwards window and an age that includes today are refused", () => {
    expect(() => createMemberWindow({})).toThrow("neither end");
    expect(() => createMemberWindow({ since: DAYS[4] ?? "", until: DAYS[1] ?? "" })).toThrow("is after until");
    expect(() => createAgeWindow({ today: "2026-09-17", days: 0 })).toThrow("at least one whole day");
    expect(() => createAgeWindow({ today: "2026-09-17", days: 1.5 })).toThrow("at least one whole day");
  });
});

describe("the ceiling and the resume point", () => {
  test("a pass stops at its ceiling and names the next member", async () => {
    const { root, collection } = await plantedCollection();

    const { done } = take(collection, { window: createMemberWindow({ since: DAYS[0] ?? "", until: DAYS[4] ?? "" }), ceiling: 2, ...live });
    const pass = await done;

    expect(pass.taken).toEqual([DAYS[0], DAYS[1]]);
    expect(pass.stopped_because).toBe("ceiling");
    // The resume point is the first member not taken.
    expect(pass.resume_from).toBe(DAYS[2]);
    expect(passHasMoreToDo(pass)).toBe(true);
    expect(held(root, DAYS)).toEqual(DAYS.slice(2));
  });

  test("running again from the resume point finishes the job, in bites of the same shape", async () => {
    const { root } = await plantedCollection();
    const window = createMemberWindow({ since: DAYS[0] ?? "", until: DAYS[4] ?? "" });
    const passes = [];

    // Bounded at four passes, so a core that stopped making progress fails here instead of hanging.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const pass = await take(collectionOf(root, DAYS), { window, ceiling: 2, ...live }).done;
      passes.push(pass);
      if (!passHasMoreToDo(pass)) break;
    }

    expect(passes.map(pass => pass.taken)).toEqual([[DAYS[0], DAYS[1]], [DAYS[2], DAYS[3]], [DAYS[4]]]);
    expect(passes.at(-1)?.stopped_because).toBe("exhausted");
    expect(passes.at(-1)?.resume_from).toBeNull();
    expect(held(root, DAYS)).toEqual([DAYS[5], DAYS[6]]);
  });

  test("a ceiling of zero surveys and deletes nothing, even on a live pass", async () => {
    const { root, collection } = await plantedCollection();

    const pass = await take(collection, { window: createMemberWindow({ since: DAYS[1] ?? "", until: DAYS[3] ?? "" }), ceiling: 0, ...live }).done;

    expect(pass.taken).toEqual([]);
    expect(pass.resume_from).toBe(DAYS[1]);
    expect(held(root, DAYS)).toEqual([...DAYS]);
  });

  test("the window is tested before the ceiling, so a filled ceiling never names a member the window never held", async () => {
    const { collection } = await plantedCollection();

    const pass = await take(collection, { window: createMemberWindow({ since: DAYS[0] ?? "", until: DAYS[1] ?? "" }), ceiling: 2, ...live }).done;

    expect(pass.stopped_because).toBe("exhausted");
    expect(pass.resume_from).toBeNull();
    expect(pass.seen).toBe(DAYS.length);
  });

  test.each([-1, 1.5, Number.NaN])("a ceiling of %p is not a count of members", async ceiling => {
    const { collection } = await plantedCollection();

    await expect(take(collection, { window: createMemberWindow({ until: DAYS[3] ?? "" }), ceiling }).done).rejects.toThrow("count of members");
  });

  test("no ceiling takes every member the window holds, and the record says none rather than a number nobody chose", async () => {
    const { root, collection } = await plantedCollection();

    const pass = await take(collection, { window: createMemberWindow({ until: DAYS[4] ?? "" }), ceiling: null, ...live }).done;

    expect(pass.ceiling).toBeNull();
    expect(pass.taken).toEqual(DAYS.slice(0, 5));
    expect(pass.stopped_because).toBe("exhausted");
    expect(held(root, DAYS)).toEqual(DAYS.slice(5));
  });

  test("a dry run names every member and deletes none, and a live pass then removes the same members and frees the same bytes", async () => {
    const { root } = await plantedCollection();
    const window = createMemberWindow({ since: DAYS[1] ?? "", until: DAYS[3] ?? "" });

    const reported = await take(collectionOf(root, DAYS), { window, ceiling: 5 }).done;

    expect(reported.dry_run).toBe(true);
    expect(held(root, DAYS)).toEqual([...DAYS]);
    const removed = await take(collectionOf(root, DAYS), { window, ceiling: 5, ...live }).done;
    expect(removed.taken).toEqual(reported.taken);
    expect(removed.bytes_freed).toBe(reported.bytes_freed);
  });

  test("says its window before it lists a member, and counts the pages its listing read", async () => {
    const failing: Collection<string> = {
      name: "files", listing: () => { throw new Error("the listing cannot be read"); }, describe: () => ({ id: "x", day: DAYS[0] ?? "", size_bytes: 0, label: "x" }), remove: () => {},
    };
    const refused = take(failing, { window: createMemberWindow({ until: DAYS[4] ?? "" }), ceiling: 3, mark: DAYS[0] ?? "" });

    await expect(refused.done).rejects.toBeInstanceOf(PruneInterruptedError);
    expect(dataOf(refused.recorder.events(), "gardener_window_chosen")).toEqual({
      severity: "info", collection: "files", since: null, until: DAYS[4], ceiling: 3, dry_run: true, mark: DAYS[0],
    });
    const { root } = await plantedCollection();
    const paged = await take(collectionOf(root, DAYS, { pagesRead: () => 4 }), { window: createMemberWindow({ until: DAYS[1] ?? "" }), ceiling: null }).done;
    const unpaged = await take(collectionOf(root, DAYS), { window: createMemberWindow({ until: DAYS[1] ?? "" }), ceiling: null }).done;
    expect([paged.pages_read, unpaged.pages_read]).toEqual([4, null]);
    expect(unpaged.idle_outcome).toBe("not-due");
  });
});

describe("an interruption, which is what atomic means here", () => {
  test("keeps what the pass already deleted, and the record says where it stopped", async () => {
    const { root, collection } = await plantedCollection();
    await makeUndeletable(root, DAYS[2] ?? "");

    const stopped = await take(collection, { window: createMemberWindow({ since: DAYS[0] ?? "", until: DAYS[4] ?? "" }), ceiling: 5, ...live }).done
      .then(() => null, (error: unknown) => error);

    expect(stopped).toBeInstanceOf(PruneInterruptedError);
    const { so_far: soFar, cause } = stopped as PruneInterruptedError;
    expect(soFar.taken).toEqual([DAYS[0], DAYS[1]]);
    expect([soFar.stopped_because, soFar.fault]).toEqual(["failed", "raised"]);
    // The next pass has to retry the one that failed.
    expect(soFar.resume_from).toBe(DAYS[2]);
    expect(statSync(pathOf(root, DAYS[2] ?? "")).isDirectory()).toBe(true);
    expect(held(root, DAYS)).toEqual(DAYS.slice(3));
    expect(cause).toBeInstanceOf(Error);
  });

  test("a member the pass cannot read still carries what went, and has no member to resume at", async () => {
    const { root, collection } = await plantedCollection();
    await makeUndeletable(root, DAYS[2] ?? "");
    const reading = { ...collection, describe: async (path: string): Promise<Member> => ({ ...collection.describe(path) as Member, size_bytes: (await readFile(path)).length }) };

    const stopped = await take(reading, { window: createMemberWindow({ until: DAYS[6] ?? "" }), ceiling: null, ...live }).done.then(() => null, (error: unknown) => error);

    const { so_far: soFar, message } = stopped as PruneInterruptedError;
    expect(soFar.taken).toEqual([DAYS[0], DAYS[1]]);
    expect([soFar.stopped_because, soFar.fault]).toEqual(["failed", "raised"]);
    expect(soFar.resume_from).toBeNull();
    expect(passHasMoreToDo(soFar)).toBe(true);
    expect(message).toContain("starts again from the oldest member");
  });

  test.each([[true, "It was a dry run, so none was deleted"], [false, "Those are gone"]])(
    "a pass whose listing fails part way says it deleted nothing only when it did not (dry run %p)", async (dryRun, said) => {
      const { root, collection } = await plantedCollection();
      await makeUndeletable(root, DAYS[2] ?? "");
      const reading = { ...collection, describe: async (path: string): Promise<Member> => ({ ...collection.describe(path) as Member, size_bytes: (await readFile(path)).length }) };

      const stopped = await take(reading, { window: createMemberWindow({ until: DAYS[6] ?? "" }), ceiling: null, dryRun }).done.then(() => null, (error: unknown) => error);

      const { so_far: soFar, message } = stopped as PruneInterruptedError;
      expect(soFar.taken).toEqual([DAYS[0], DAYS[1]]);
      expect(message).toContain(said);
      if (dryRun) {
        expect(message).not.toContain("gone");
        expect(held(root, DAYS)).toEqual([DAYS[0], ...DAYS.slice(1, 2), ...DAYS.slice(3)]);
      }
    },
  );

  test("a collection that will not let a member go is recorded by its id, counted against the ceiling, and passed", async () => {
    const { root } = await plantedCollection();
    const refusing = collectionOf(root, DAYS, {
      remove: async path => { if (path === pathOf(root, DAYS[1] ?? "")) throw new GithubApiError(422); await unlink(path); },
    });

    const pass = await take(refusing, { window: createMemberWindow({ until: DAYS[4] ?? "" }), ceiling: 3, ...live }).done;

    expect(pass.taken).toEqual([DAYS[0], DAYS[2]]);
    expect(pass.recovered).toEqual([{ note: "not-deletable", subject: DAYS[1] }]);
    expect([pass.stopped_because, pass.resume_from]).toEqual(["ceiling", DAYS[3]]);
    expect(held(root, DAYS)).toEqual(DAYS.slice(1, 2).concat(DAYS.slice(3)));
  });

  test.each<[string, Error, string, string | null]>([
    ["an API that did not answer", new GithubApiError(503), "deferred", "api-unavailable"],
    ["a member already gone, which the driver absorbs before this reads it", new GithubApiError(404), "failed", "raised"],
    ["an ordinary refusal", new GithubApiError(401), "failed", "raised"],
  ])("%s stops the pass %s with the fault %s, at the member it was deleting", async (_label, failure, stop, fault) => {
    const { root } = await plantedCollection();
    const failing = collectionOf(root, DAYS, { remove: async path => { if (path === pathOf(root, DAYS[1] ?? "")) throw failure; await unlink(path); } });

    const stopped = await take(failing, { window: createMemberWindow({ until: DAYS[4] ?? "" }), ceiling: null, ...live }).done.then(() => null, (error: unknown) => error);

    const { so_far: soFar } = stopped as PruneInterruptedError;
    expect([soFar.stopped_because, soFar.fault, soFar.resume_from, soFar.taken]).toEqual([stop, fault, DAYS[1], [DAYS[0]]]);
  });
});

describe("a walk from a mark", () => {
  async function aWalk(names: readonly string[] = WALK, changes: Partial<Collection<string>> = {}) {
    const root = await makeCheckout(Object.fromEntries(names.map(name => [`${name}.txt`, name])));
    return { root, collection: collectionOf(root, names, changes) };
  }
  const line = createMemberWindow({ until: "2026-08-02" });

  test("that runs out has handled every day to its line", async () => {
    const { collection } = await aWalk();

    const pass = await take(collection, { window: line, ceiling: null, mark: "2026-07-28" }).done;

    expect([pass.stopped_because, pass.handled_through]).toEqual(["exhausted", "2026-08-02"]);
  });

  test("passes over what its mark has handled", async () => {
    const { root, collection } = await aWalk(["2026-07-28-a", ...WALK]);

    const pass = await take(collection, { window: line, ceiling: null, mark: "2026-07-28", ...live }).done;

    expect(pass.taken).toEqual(WALK);
    expect([pass.seen, pass.selected]).toEqual([6, 5]);
    expect(held(root, ["2026-07-28-a", ...WALK])).toEqual(["2026-07-28-a"]);
  });

  test.each([[2, "2026-07-28"], [3, "2026-07-29"]])("a live walk its ceiling of %i stops leaves the mark on the last whole day, %s", async (ceiling, through) => {
    const { collection } = await aWalk();

    const pass = await take(collection, { window: line, ceiling, mark: "2026-07-28", ...live }).done;

    expect(pass.stopped_because).toBe("ceiling");
    expect(pass.taken).toEqual(WALK.slice(0, ceiling));
    expect(pass.handled_through).toBe(through);
  });

  test("a dry walk past its ceiling counts the rest of the day without naming it, and moves its mark", async () => {
    const { root, collection } = await aWalk();

    const pass = await take(collection, { window: line, ceiling: 1, mark: "2026-07-28" }).done;

    expect(pass.taken).toEqual(["2026-07-29-a"]);
    expect([pass.stopped_because, pass.resume_from]).toEqual(["ceiling", "2026-07-29-b"]);
    expect(pass.selected).toBe(4);
    expect(pass.handled_through).toBe("2026-07-29");
    expect(held(root, WALK)).toEqual([...WALK]);
  });

  test("a dry walk that counts to the end of its listing reaches the line", async () => {
    const { collection } = await aWalk(WALK.slice(0, 3));

    const pass = await take(collection, { window: line, ceiling: 1, mark: "2026-07-28" }).done;

    expect([pass.stopped_because, pass.resume_from, pass.handled_through]).toEqual(["ceiling", "2026-07-29-b", "2026-08-02"]);
  });

  test("whose mark is its line reads nothing: the listing is never asked", async () => {
    const asked: string[] = [];
    const { collection } = await aWalk(WALK, { listing: () => { asked.push("listing"); return []; } });

    const pass = await take(collection, { window: createMemberWindow({ until: "2026-07-30" }), ceiling: null, mark: "2026-07-30" }).done;

    expect(asked).toEqual([]);
    expect([pass.stopped_because, pass.seen, pass.handled_through]).toEqual(["exhausted", 0, "2026-07-30"]);
  });

  test("out of day order keeps its mark and says so, and still takes every member the window holds", async () => {
    const { root, collection } = await aWalk();
    const order = [...WALK].sort((a, b) => (a.slice(-1) + a).localeCompare(b.slice(-1) + b));
    const shuffled = { ...collection, listing: function* () { for (const name of order) yield pathOf(root, name); } };

    const { recorder, done } = take(shuffled, { window: line, ceiling: null, mark: "2026-07-28", ...live });
    const pass = await done;

    expect([...pass.taken].sort()).toEqual([...WALK]);
    expect(pass.handled_through).toBe("2026-07-28");
    const late = dataOf(recorder.events(), "gardener_member_out_of_order");
    expect(late.collection).toBe("files");
    // The member it names came from an earlier day.
    expect(late.day < late.after).toBe(true);
  });

  test.each<[number | null, string]>([[null, "2026-08-02"], [1, "2026-07-29"]])(
    "a listing that reports a gap keeps the mark however the pass ends (ceiling %p)", async (ceiling, moved) => {
      const { root } = await aWalk();
      const intact = await take(collectionOf(root, WALK), { window: line, ceiling, mark: "2026-07-28" }).done;

      const held_ = await take(collectionOf(root, WALK, { listingIntact: () => false }), { window: line, ceiling, mark: "2026-07-28" }).done;

      // The same walk moves its mark to `moved`, so the mark it keeps is the listing's report alone.
      expect(intact.handled_through).toBe(moved);
      expect([held_.taken, held_.stopped_because]).toEqual([intact.taken, intact.stopped_because]);
      expect(held_.handled_through).toBe("2026-07-28");
    },
  );

  test("a live walk that fails keeps its mark on the last whole day", async () => {
    const { root, collection } = await aWalk();
    await makeUndeletable(root, "2026-07-30-a");

    const stopped = await take(collection, { window: line, ceiling: null, mark: "2026-07-28", ...live }).done.then(() => null, (error: unknown) => error);

    const { so_far: soFar } = stopped as PruneInterruptedError;
    expect(soFar.taken).toEqual(WALK.slice(0, 3));
    expect(soFar.handled_through).toBe("2026-07-29");
  });

  test("a pass with no mark records no day", async () => {
    const { collection } = await plantedCollection();

    expect((await take(collection, { window: createMemberWindow({ until: DAYS[4] ?? "" }), ceiling: null }).done).handled_through).toBeNull();
  });

  test.each<[string, MemberWindow, string, string]>([
    ["a mark that is not a day", line, "2026-7-28", "YYYY-MM-DD"],
    ["a window with no line", createMemberWindow({ since: "2026-07-01" }), "2026-07-28", "window's last day"],
  ])("needs a day to start after and a line to end on: %s", async (_label, window, mark, refusal) => {
    const { collection } = await aWalk();

    await expect(take(collection, { window, ceiling: null, mark }).done).rejects.toThrow(refusal);
  });
});

describe("what a member may say about itself", () => {
  const listed = (members: Member[]): Collection<Member> => ({
    name: "files", listing: () => members, describe: member => member, remove: () => {},
  });
  const member = (changes: Partial<Member>): Member => ({ id: "2026-07-29-a", day: "2026-07-29", size_bytes: 1, label: "a", ...changes });
  // A live pass over one sound member and then one that says `changes`: what stopped it, and every member `remove` was handed.
  async function passOver(window: MemberWindow, changes: Partial<Member>) {
    const removed: string[] = [];
    const collection = { ...listed([member({}), member(changes)]), remove: (taken: Member) => { removed.push(taken.id); } };
    const recorder = recordGardenerEvents();

    const stopped = await takeMembers(collection, { window, ceiling: null, dryRun: false, emit: recorder.emit })
      .then(() => null, (error: unknown) => error);

    return { soFar: (stopped as PruneInterruptedError).so_far, removed };
  }

  test.each([
    ["an id that climbs out of a folder", { id: "state/../etc/passwd" }],
    ["an id with an empty segment", { id: "state//x" }],
    ["an id that is a dot segment", { id: "state/./x" }],
    ["an id that starts with a slash", { id: "/state/x" }],
    ["an id with a space", { id: "state/with space" }],
    ["an id with a query string", { id: "123?x=1" }],
    ["a day that is not a day", { day: "yesterday" }],
    ["a day without its hyphens", { day: "20260729" }],
    ["a size that is negative", { size_bytes: -1 }],
    ["a size that is a fraction", { size_bytes: 1.5 }],
  ])("%s stops the pass as a defect, before the window sees the member", async (_label, changes) => {
    const { soFar, removed } = await passOver(createMemberWindow({ since: "2026-01-01" }), changes);

    expect([soFar.stopped_because, soFar.fault, soFar.taken]).toEqual(["failed", "raised", ["2026-07-29-a"]]);
    expect(removed).toEqual(["2026-07-29-a"]);
  });

  // An age window has no lower end, so an empty day, or one that sorts below every line, is "not after the line":
  // Python took the member. This port stops the pass instead, a declared divergence that no comparison of what the
  // two take may include.
  test.each([
    ["an empty day", ""],
    ["a day that sorts below every line", "0000-01-01"],
  ])("%s, which an age window holds, stops the pass and is never handed to remove", async (_label, day) => {
    const window = createAgeWindow({ today: "2026-09-17", days: 30 });

    const { soFar, removed } = await passOver(window, { id: "2026-07-29-b", day });

    expect(window.holds(day)).toBe(true);
    expect([soFar.stopped_because, soFar.fault, soFar.taken]).toEqual(["failed", "raised", ["2026-07-29-a"]]);
    expect(removed).toEqual(["2026-07-29-a"]);
  });

  test.each(["2026-07-29", "state/traces/2026/09/01/0001-0.jsonl", "9472586501", "a..b/c"])("the id %j is accepted", id => {
    expect(readMemberId(id)).toBe(id);
  });
});

describe("a name a caller types", () => {
  test("a refused name is answered with its reason", () => {
    const refusal = () => refuseByName("published", { allowed: ["item-health"], refused: { published: "it cannot forget" } });

    expect(refusal).toThrow(TaskInputError);
    expect(refusal).toThrow("published is refused: it cannot forget. This prunes item-health");
  });

  test.each(["state/item-health", "../item-health", "/etc/passwd", "traces", "", "constructor", "__proto__"])(
    "%j is outside the vocabulary, and a path is never a name", name => {
      expect(() => refuseByName(name, { allowed: ["item-health"], refused: {} })).toThrow("the name of a collection");
    },
  );

  test("a name in the vocabulary is returned, and the noun in a refusal is the caller's own word", () => {
    expect(refuseByName("item-health", { allowed: ["item-health"], refused: {} })).toBe("item-health");
    expect(() => refuseByName("nope", { allowed: ["item-health"], refused: { published: "x" }, noun: "ledger" })).toThrow(
      /the name of a ledger.*This prunes item-health; published are refused by name/,
    );
  });
});
