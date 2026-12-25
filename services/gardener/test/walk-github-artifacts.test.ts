/** Does the walk of the artifacts from the oldest end read each page once, check each before use, and say each check that fails, once? */
import { describe, expect, test } from "bun:test";
import { createGhCollectionApi } from "../src/create-github-collection-api";
import { TaskInputError } from "../src/declare-task-errors";
import { PruneInterruptedError } from "../src/declare-task-pass";
import { GithubPageRefused } from "../src/read-github-page";
import type { ArtifactRecord } from "../src/read-github-page";
import { createAgeWindow, createMemberWindow, takeMembers } from "../src/take-collection-members";
import { createArtifactsCollection } from "../src/walk-github-artifacts";
import { REPOSITORY, artifactAddress, artifactPages, oldestFirstArtifacts, serveGithub } from "./build-github-replies";
import type { ArtifactCells, Refusal } from "./build-github-replies";
import { dataOf, recordGardenerEvents } from "./record-gardener-events";

const LINE = "2026-09-05";
const idsOf = (world: readonly ArtifactCells[]): string[] => world.map(artifact => String(artifact.id));
const pageAnswers = (world: readonly ArtifactCells[], total = world.length) => artifactPages(world, total);

function walkOf(answers: Record<string, unknown>, through = LINE, options: { refusing?: Record<string, Refusal>; onRemove?: (path: string) => void } = {}) {
  const github = serveGithub({ answers, ...options });
  const { emit, events } = recordGardenerEvents();
  const collection = createArtifactsCollection(createGhCollectionApi({ run: github.run, repository: REPOSITORY }), { through, emit });
  return { github, collection, events };
}

async function listed(collection: ReturnType<typeof walkOf>["collection"]): Promise<ArtifactRecord[]> {
  const found: ArtifactRecord[] = [];
  for await (const record of collection.listing() as AsyncIterable<ArtifactRecord>) found.push(record);
  return found;
}

const pages = (...numbers: number[]): string[] => numbers.map(artifactAddress);

describe("the artifacts of a repository's oldest end", () => {
  test("become members with the id, the day, the size and the name the page gave", async () => {
    const { collection } = walkOf(pageAnswers(oldestFirstArtifacts()));

    const members = [];
    for (const raw of await listed(collection)) members.push(await collection.describe(raw));

    expect(members).toHaveLength(10);
    expect(members[0]).toEqual({ id: "9000000000", day: "2026-08-22", size_bytes: 100, label: "artifact-9000000000" });
  });

  test("are read as the last page and one more, handed on oldest first, and every page the pass read is counted", async () => {
    const world = oldestFirstArtifacts();
    const { github, collection, events } = walkOf(pageAnswers(world));

    const members = await listed(collection);

    expect(github.read).toEqual(pages(1, 4, 3));
    expect(members.map(member => member.id)).toEqual(idsOf(world.slice(0, 10)));
    expect(collection.listingIntact?.()).toBe(true);
    expect(collection.pagesRead?.()).toBe(3);
    expect(events()).toEqual([]);
  });

  test("an empty collection is one page read, nothing listed and nothing wrong", async () => {
    const { github, collection } = walkOf({ [artifactAddress(1)]: { total_count: 0, artifacts: [] } });

    expect(await listed(collection)).toEqual([]);
    expect(github.read).toEqual(pages(1));
    expect(collection.listingIntact?.()).toBe(true);
    expect(collection.pagesRead?.()).toBe(1);
  });

  test("end the walk at the line only after the next page was read and checked", async () => {
    const { github, collection } = walkOf(pageAnswers(oldestFirstArtifacts()), "2026-09-17");

    const members = await listed(collection);

    expect(github.read).toEqual(pages(1, 4, 3, 2));
    expect(members).toHaveLength(13 + 27);
    expect(collection.listingIntact?.()).toBe(true);
  });
});

describe("a page that comes out of day order", () => {
  test("times that cross inside one UTC day do not send the walk through every page", async () => {
    // GitHub orders by id, and an artifact's instant can disagree with its id by up to an hour: page 3's newest
    // by id was made at 22:14, page 2's oldest at 22:02 of the same day, so a check by instant would fail here.
    const world = oldestFirstArtifacts();
    world[112] = { ...world[112]!, created_at: "2026-09-22T22:14:00Z" };
    world[113] = { ...world[113]!, created_at: "2026-09-22T22:02:00Z" };
    expect(world[112]!.created_at > world[113]!.created_at).toBe(true);
    const { github, collection, events } = walkOf(pageAnswers(world), "2026-09-17");

    const members = await listed(collection);

    expect(github.read).toEqual(pages(1, 4, 3, 2));
    expect(collection.listingIntact?.()).toBe(true);
    expect(members).toHaveLength(13 + 27);
    expect(events()).toEqual([]);
  });

  test("sends it through every page, each once and still from the last back, and says so once", async () => {
    // Page 4's newest artifact moved to 00:05 on 2026-09-23, a day after the oldest day on page 3: the two pages cross midnight.
    const world = oldestFirstArtifacts();
    world[12] = { ...world[12]!, created_at: "2026-09-23T00:05:00Z" };
    const { github, collection, events } = walkOf(pageAnswers(world));

    const members = await listed(collection);

    expect(github.read).toEqual(pages(1, 4, 3, 2));
    expect(new Set(members.map(member => member.id)).size).toBe(313);
    expect(members).toHaveLength(313);
    expect(collection.listingIntact?.()).toBe(false);
    expect(dataOf(events(), "gardener_page_out_of_order")).toEqual({ severity: "warning", collection: "workflow-artifacts", page: 3 });
  });
});

describe("a count that does not agree with itself", () => {
  test("a count that grows between two reads leaves the walk not intact, said once with both counts", async () => {
    const world = oldestFirstArtifacts();
    const grown = { ...pageAnswers(world), [artifactAddress(3)]: { total_count: 314, artifacts: [...world].reverse().slice(200, 300) } };
    const { github, collection, events } = walkOf(grown);

    const members = await listed(collection);

    expect(github.read).toEqual(pages(1, 4, 3));
    expect(members).toHaveLength(10);
    expect(collection.listingIntact?.()).toBe(false);
    expect(dataOf(events(), "gardener_page_count_changed")).toEqual({ severity: "warning", collection: "workflow-artifacts", page: 3, counted: 314, expected: 313 });
  });

  test.each<[string, number, ((answers: Record<string, unknown>, total: number) => void) | null, number[], boolean]>([
    ["a full last page with artifacts after it", 300, null, [1, 3, 4, 2], false],
    ["a last page holding more than is left", 250, null, [1, 3, 2], false],
    ["a full last page with nothing after it", 300, (answers, total) => { answers[artifactAddress(4)] = { total_count: total, artifacts: [] }; }, [1, 3, 4, 2], true],
  ])("the list must end where the first page count says: %s", async (_label, counted, after, reads, intact) => {
    const answers = pageAnswers(oldestFirstArtifacts(), counted) as Record<string, unknown>;
    after?.(answers, counted);
    const { github, collection, events } = walkOf(answers);

    const members = await listed(collection);

    expect(github.read).toEqual(pages(...reads));
    expect(members).toEqual([]);
    expect(collection.listingIntact?.()).toBe(intact);
    expect(events().map(event => event.type)).toEqual(intact ? [] : ["gardener_list_end_missing"]);
    if (!intact) expect(dataOf(events(), "gardener_list_end_missing")).toEqual({ severity: "warning", collection: "workflow-artifacts", page: 3, first_count: counted });
  });

  test("a page read after deletes is held to the count they left, so the walk's own deletes are not a gap", async () => {
    // Page 2 is read after page 4's 13 artifacts went, so GitHub counts 313 less 13.
    const answers = { ...pageAnswers(oldestFirstArtifacts()), [artifactAddress(2)]: { total_count: 300, artifacts: [...oldestFirstArtifacts()].reverse().slice(100, 200) } };
    const { github, collection, events } = walkOf(answers, "2026-09-17");

    const pass = await takeMembers(collection, {
      window: createMemberWindow({ until: "2026-09-17" }), ceiling: null, dryRun: false, mark: "2026-08-19", emit: recordGardenerEvents().emit,
    });

    expect(github.read).toEqual(pages(1, 4, 3, 2));
    expect(github.removed).toHaveLength(13 + 27);
    expect(events()).toEqual([]);
    expect([pass.stopped_because, pass.handled_through]).toEqual(["exhausted", "2026-09-17"]);
  });
});

describe("a pass over the artifacts", () => {
  const WINDOW_ON_THE_RECORDING_DAY = createAgeWindow({ today: "2026-10-05", days: 30 });
  const oldest = (count: number): ArtifactCells[] => oldestFirstArtifacts().slice(0, count);
  const live = (collection: ReturnType<typeof walkOf>["collection"], ceiling: number | null, mark: string | null = null) => takeMembers(collection, {
    window: WINDOW_ON_THE_RECORDING_DAY, ceiling, dryRun: false, mark, emit: recordGardenerEvents().emit,
  });

  test("deletes one artifact a call, oldest first, each naming the artifact it listed", async () => {
    const { github, collection } = walkOf(pageAnswers(oldestFirstArtifacts()));

    const pass = await live(collection, 5);

    expect(github.removed).toEqual(oldest(5).map(artifact => `actions/artifacts/${artifact.id}`));
    expect(pass.taken).toEqual(idsOf(oldest(5)));
    expect(pass.bytes_freed).toBe(oldest(5).reduce((sum, artifact) => sum + artifact.size_in_bytes, 0));
    expect(pass.stopped_because).toBe("ceiling");
  });

  test("holds the upper end of an age window inclusive: the line's own day goes, the day after does not", async () => {
    const { collection } = walkOf(pageAnswers(oldestFirstArtifacts()), "2026-08-23");

    const pass = await takeMembers(collection, { window: createAgeWindow({ today: "2026-09-22", days: 30 }), ceiling: null, emit: recordGardenerEvents().emit });

    expect(pass.until).toBe("2026-08-23");
    expect(pass.taken).toEqual(idsOf(oldest(9)));
  });

  test("a dry run reads the collection and calls no delete", async () => {
    const { github, collection } = walkOf(pageAnswers(oldestFirstArtifacts()));

    const pass = await takeMembers(collection, { window: WINDOW_ON_THE_RECORDING_DAY, ceiling: 50, emit: recordGardenerEvents().emit });

    expect(github.removed).toEqual([]);
    expect(pass.taken).toHaveLength(10);
  });

  test("a member GitHub will not delete is recorded by its id and the members either side go", async () => {
    const [one, two, three, four] = idsOf(oldest(4)) as [string, string, string, string];
    const { github, collection } = walkOf(pageAnswers(oldestFirstArtifacts()), LINE, { refusing: { [`actions/artifacts/${two}`]: 422 } });

    const pass = await live(collection, 3);

    expect(github.removed).toEqual([`actions/artifacts/${one}`, `actions/artifacts/${three}`]);
    expect(pass.taken).toEqual([one, three]);
    expect(pass.recovered).toEqual([{ note: "not-deletable", subject: two }]);
    expect([pass.stopped_because, pass.resume_from, pass.fault]).toEqual(["ceiling", four, null]);
  });

  test.each([404, 410])("a member GitHub answers %i for is already gone and counts as deleted", async status => {
    const [one, two, three] = idsOf(oldest(3)) as [string, string, string];
    const { github, collection } = walkOf(pageAnswers(oldestFirstArtifacts()), LINE, { refusing: { [`actions/artifacts/${two}`]: status } });

    const pass = await live(collection, 3);

    expect(github.removed).toEqual([`actions/artifacts/${one}`, `actions/artifacts/${three}`]);
    expect([pass.taken, pass.recovered]).toEqual([[one, two, three], []]);
  });

  test.each<[string, Refusal]>([["a 403", 403], ["a 401", 401]])("%s on a delete says the request was wrong, so the pass stops as a defect where it was", async (_label, refusal) => {
    const [first, second] = idsOf(oldest(2)) as [string, string];
    const { github, collection } = walkOf(pageAnswers(oldestFirstArtifacts()), LINE, { refusing: { [`actions/artifacts/${second}`]: refusal } });

    const stopped = await live(collection, 5).catch((error: unknown) => error);

    expect(stopped).toBeInstanceOf(PruneInterruptedError);
    const { so_far } = stopped as PruneInterruptedError;
    expect(github.removed).toEqual([`actions/artifacts/${first}`]);
    expect([so_far.taken, so_far.resume_from, so_far.stopped_because, so_far.fault]).toEqual([[first], second, "failed", "raised"]);
  });

  test.each<[string, Refusal]>([
    ["a 503", 503], ["a 429", 429], ["a 403 with the rate limit spent", { status: 403, headers: ["X-RateLimit-Remaining: 0"] }],
  ])("%s for the first page defers the pass and its mark does not move", async (_label, refusal) => {
    const { github, collection } = walkOf(pageAnswers(oldestFirstArtifacts()), LINE, { refusing: { [artifactAddress(1)]: refusal } });

    const stopped = await takeMembers(collection, {
      window: createMemberWindow({ until: LINE }), ceiling: 50, dryRun: false, mark: "2026-08-19", emit: recordGardenerEvents().emit,
    }).catch((error: unknown) => error);

    expect(stopped).toBeInstanceOf(PruneInterruptedError);
    const { so_far, message } = stopped as PruneInterruptedError;
    expect([so_far.stopped_because, so_far.fault]).toEqual(["deferred", "api-unavailable"]);
    expect([so_far.taken, so_far.resume_from, so_far.handled_through]).toEqual([[], null, "2026-08-19"]);
    expect(github.removed).toEqual([]);
    expect(message).toContain("was deferred (api-unavailable)");
  });

  test("a page that is not the documented shape stops the pass before it takes a member, and quotes nothing it read", async () => {
    const answers = { ...pageAnswers(oldestFirstArtifacts()), [artifactAddress(3)]: { total_count: 313, artifacts: [{ id: 5, created_at: "2026-09-16T00:00:00Z", name: "ghp_secretvalue" }] } };
    const { github, collection } = walkOf(answers);

    const stopped = await live(collection, 50).catch((error: unknown) => error);

    expect(stopped).toBeInstanceOf(PruneInterruptedError);
    const { so_far, cause, message } = stopped as PruneInterruptedError;
    expect(cause).toBeInstanceOf(GithubPageRefused);
    expect([so_far.taken, so_far.stopped_because, so_far.fault]).toEqual([[], "failed", "raised"]);
    expect(github.removed).toEqual([]);
    expect(message).not.toContain("ghp_secretvalue");
  });

  test("the first page of a collection with one page is the last, and its end is checked without a page read past it", async () => {
    const small = oldestFirstArtifacts().slice(0, 40);
    const { github, collection } = walkOf(pageAnswers(small), "2026-09-30");

    const members = await listed(collection);

    expect(github.read).toEqual(pages(1));
    expect(members).toHaveLength(40);
    expect(collection.listingIntact?.()).toBe(true);
  });

  test("a walk ends on a real UTC day, or it is refused before any request", () => {
    const github = serveGithub();
    const make = (through: string) => createArtifactsCollection(createGhCollectionApi({ run: github.run, repository: REPOSITORY }), { through, emit: recordGardenerEvents().emit });

    expect(() => make("soon")).toThrow(TaskInputError);
    expect(() => make("2026-13-01")).toThrow(TaskInputError);
    expect(github.read).toEqual([]);
  });
});
