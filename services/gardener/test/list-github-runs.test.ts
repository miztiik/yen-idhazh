/** Are the workflow runs of a span of UTC days listed a day at a time, oldest first, under the limits of GitHub's search? */
import { describe, expect, test } from "bun:test";
import { createRunsCollection } from "../src/list-github-runs";
import { createGhCollectionApi } from "../src/create-github-collection-api";
import { PAGE_SIZE, SEARCH_LIMIT } from "../src/declare-github-paging";
import { TaskInputError } from "../src/declare-task-errors";
import { GithubPageRefused } from "../src/read-github-page";
import type { RunRecord } from "../src/read-github-page";
import { createMemberWindow, takeMembers } from "../src/take-collection-members";
import { PAGE, REPOSITORY, crowdedDayAnswers, dayPages, daySpan, hourSpan, runsOfDay, searchAddress, serveGithub } from "./build-github-replies";
import { recordGardenerEvents } from "./record-gardener-events";

const api = (github: ReturnType<typeof serveGithub>) => createGhCollectionApi({ run: github.run, repository: REPOSITORY });

async function listed(github: ReturnType<typeof serveGithub>, after: string, through: string): Promise<RunRecord[]> {
  const found: RunRecord[] = [];
  for await (const record of createRunsCollection(api(github), { after, through }).listing() as AsyncIterable<RunRecord>) found.push(record);
  return found;
}

describe("the runs of a span", () => {
  test("are searched one UTC day at a time, oldest first, each span from 00:00:00Z to 23:59:59Z so GitHub chooses no time zone", async () => {
    const github = serveGithub({
      answers: Object.assign({}, ...["01", "02", "03", "04", "05", "06"].map(date => dayPages(`2026-07-${date}`, runsOfDay(`2026-07-${date}`, 3, Number(date) * 100)))),
    });

    const members = await listed(github, "2026-06-30", "2026-07-06");

    expect(github.read[0]).toBe("actions/runs?created=2026-07-01T00:00:00Z..2026-07-01T23:59:59Z&per_page=100&page=1");
    expect(github.read).toEqual(["01", "02", "03", "04", "05", "06"].map(date => searchAddress(daySpan(`2026-07-${date}`))));
    expect(members.map(member => member.created_at.slice(0, 10))).toEqual(["01", "01", "01", "02", "02", "02", "03", "03", "03", "04", "04", "04", "05", "05", "05", "06", "06", "06"].map(date => `2026-07-${date}`));
  });

  test("a span of no day lists nothing and asks nothing", async () => {
    const github = serveGithub();

    expect(await listed(github, "2026-07-06", "2026-07-06")).toEqual([]);
    expect(await listed(github, "2026-07-07", "2026-07-06")).toEqual([]);
    expect(github.read).toEqual([]);
  });

  test("a run reports no size rather than a made-up one, and the day it was created", async () => {
    const github = serveGithub({ answers: dayPages("2026-08-22", runsOfDay("2026-08-22", 43, 500)) });
    const collection = createRunsCollection(api(github), { after: "2026-08-21", through: "2026-08-22" });

    const members = [];
    for await (const raw of collection.listing() as AsyncIterable<RunRecord>) members.push(await collection.describe(raw));

    expect(members).toHaveLength(43);
    expect(new Set(members.map(member => member.size_bytes))).toEqual(new Set([0]));
    expect(new Set(members.map(member => member.day))).toEqual(new Set(["2026-08-22"]));
    expect(members[0]).toEqual({ id: "543", day: "2026-08-22", size_bytes: 0, label: "ci" });
  });

  test("a search is read from its last page back: the first page for its count, handed on last", async () => {
    const runs = runsOfDay("2026-08-25", 121, 1000);
    const github = serveGithub({ answers: dayPages("2026-08-25", runs) });

    const members = await listed(github, "2026-08-24", "2026-08-25");

    expect(github.read).toEqual([searchAddress(daySpan("2026-08-25")), searchAddress(daySpan("2026-08-25"), 2)]);
    expect(members.map(member => member.id)).toEqual([...runs.slice(PAGE), ...runs.slice(0, PAGE)].map(run => String(run.id)));
  });

  test("a live walk that deletes as it reads misses no run of a two page day", async () => {
    // A shelf GitHub pages while the pass deletes from it: every delete moves each later run up one place.
    let shelf = runsOfDay("2026-08-25", 121, 1000);
    const github = serveGithub({
      answer: path => {
        const page = [1, 2, 3].find(number => path === searchAddress(daySpan("2026-08-25"), number));
        return page === undefined ? undefined : { total_count: shelf.length, workflow_runs: shelf.slice((page - 1) * PAGE, page * PAGE) };
      },
      onRemove: path => { shelf = shelf.filter(run => `actions/runs/${run.id}` !== path); },
    });

    const pass = await takeMembers(createRunsCollection(api(github), { after: "2026-08-24", through: "2026-08-25" }), {
      window: createMemberWindow({ until: "2026-08-25" }), ceiling: 200, dryRun: false, mark: "2026-08-24", emit: recordGardenerEvents().emit,
    });

    expect(github.removed).toHaveLength(121);
    expect(new Set(github.removed).size).toBe(121);
    expect(shelf).toEqual([]);
    expect([pass.stopped_because, pass.handled_through]).toEqual(["exhausted", "2026-08-25"]);
  });

  test("counts every page it read", async () => {
    const github = serveGithub({ answers: dayPages("2026-08-25", runsOfDay("2026-08-25", 121, 1000)) });
    const collection = createRunsCollection(api(github), { after: "2026-08-24", through: "2026-08-25" });

    expect(collection.pagesRead?.()).toBe(0);
    for await (const _raw of collection.listing() as AsyncIterable<RunRecord>) { /* read every page */ }

    expect(collection.pagesRead?.()).toBe(2);
  });
});

describe("a day that holds more than one search returns", () => {
  // 43 runs in the day, all of them in hours 3, 5 and 8, as a day counted at 1,001 holds them.
  const crowdedDay = (day: string) => crowdedDayAnswers(day, { 3: 2, 5: 3, 8: 38 });

  test("is searched an hour at a time, and the day's own first answer is dropped so each run is listed once", async () => {
    const github = serveGithub({ answers: crowdedDay("2026-08-22") });

    const members = await listed(github, "2026-08-21", "2026-08-22");

    expect(github.read).toEqual([searchAddress(daySpan("2026-08-22")), ...Array.from({ length: 24 }, (_unused, hour) => searchAddress(hourSpan("2026-08-22", hour)))]);
    expect(members).toHaveLength(43);
    expect(new Set(members.map(member => member.id)).size).toBe(43);
    expect(members.every(member => Number(member.id) < 900_000)).toBe(true);
  });

  test("is the day's own search when it holds exactly the most one search returns", async () => {
    const github = serveGithub({ answers: dayPages("2026-08-22", runsOfDay("2026-08-22", SEARCH_LIMIT, 5000)) });

    const members = await listed(github, "2026-08-21", "2026-08-22");

    expect(members).toHaveLength(SEARCH_LIMIT);
    expect(github.read).toEqual([1, 10, 9, 8, 7, 6, 5, 4, 3, 2].map(page => searchAddress(daySpan("2026-08-22"), page)));
  });

  test("with an hour over it is refused by name, and no later hour is read", async () => {
    const answers = { ...crowdedDay("2026-08-22"), [searchAddress(hourSpan("2026-08-22", 9))]: { total_count: SEARCH_LIMIT + 1, workflow_runs: runsOfDay("2026-08-22", PAGE, 1, 9) } };
    const github = serveGithub({ answers });

    const refused = await listed(github, "2026-08-21", "2026-08-22").catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(TaskInputError);
    expect((refused as Error).message).toContain("in the hour from 2026-08-22T09:00:00Z");
    expect(github.read.at(-1)).toBe(searchAddress(hourSpan("2026-08-22", 9)));
  });
});

describe("a span's boundaries and its pages", () => {
  test.each([["2026-07-0", "2026-07-06"], ["2026-07-01", "tomorrow"], ["", "2026-07-06"]])("a span from %j to %j is refused before any request", (after, through) => {
    const github = serveGithub();

    expect(() => createRunsCollection(api(github), { after, through })).toThrow(TaskInputError);
    expect(github.read).toEqual([]);
  });

  test("a page that is not the documented shape refuses before one of its runs is listed, by a word and not by what it said", async () => {
    const answers = { [searchAddress(daySpan("2026-08-22"))]: { total_count: 1, workflow_runs: [{ id: "ghp_secretvalue", created_at: "2026-08-22T01:00:00Z" }] } };
    const refused = await listed(serveGithub({ answers }), "2026-08-21", "2026-08-22").catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(GithubPageRefused);
    expect((refused as GithubPageRefused).reason).toBe("id-invalid");
    expect((refused as Error).message).not.toContain("ghp_secretvalue");
  });

  test("a search whose answer carries no count is refused", async () => {
    const refused = await listed(serveGithub({ answers: { [searchAddress(daySpan("2026-08-22"))]: { workflow_runs: [] } } }), "2026-08-21", "2026-08-22").catch((error: unknown) => error);

    expect((refused as GithubPageRefused).reason).toBe("count-invalid");
  });

  test("the numbers of GitHub's paging are the ones this code was written against", () => {
    expect([PAGE_SIZE, SEARCH_LIMIT]).toEqual([100, 1000]);
  });
});
