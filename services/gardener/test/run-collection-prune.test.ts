/** Does the collection task prune the collection its declaration names, by its window and from its own mark, exactly as it ships? */
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CollectionPruneRowSchema, PrunableCollectionSchema, TaskPolicySchema } from "@idhazh/common-contracts";
import type { CollectionPruneRow, CollectionTaskPolicy, TaskPolicy } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { checkWrittenPathsAreOwned } from "../src/check-written-paths-are-owned";
import { createCollectionPruneTask } from "../src/create-collection-prune-task";
import { TaskInputError } from "../src/declare-task-errors";
import type { TaskContext } from "../src/declare-task-context";
import { PruneInterruptedError } from "../src/declare-task-pass";
import type { Pass } from "../src/declare-task-pass";
import { GithubPageRefused } from "../src/read-github-page";
import { readGardenerDeclarations } from "../src/read-gardener-declarations";
import {
  ENVIRONMENT, REPOSITORY, artifactAddress, artifactPages, branchRun, branchesAddress, countThrough, crowdedDayAnswers, dayPages, daySpan, hourSpan,
  leftoverAnswers, mainWorkflowsAddress, oldestFirstArtifacts, repositoryCreated, runsOfDay, searchAddress, serveGithub, workflowRunsAddress, workflowsAddress,
} from "./build-github-replies";
import type { ServeOptions } from "./build-github-replies";
import { buildTaskContext } from "./build-task-context";
import { makeFolder, removeCheckouts } from "./make-checkout";
import { dataOf, recordGardenerEvents } from "./record-gardener-events";
import { fileRecord } from "./write-gardener-record";

const COMMITTED_CONFIG = fileURLToPath(new URL("../../../config", import.meta.url));
const catalog = parseLedgerCatalog(JSON.parse(readFileSync(`${COMMITTED_CONFIG}/ledgers.json`, "utf8")));
const { tasks: committed } = await readGardenerDeclarations(COMMITTED_CONFIG);
const FOLDERS = ["state/compact/gardener", "state/raw/gardener"];

// A wake the recorded pages were read against: the newest member is two days old.
const WAKE = "2026-09-18";
// Ninety days back is 2026-07-06, which fell before the repository was created on 2026-08-20, so no run is that old yet.
const ORACLE_WAKE = "2026-10-04";
// The wake whose ninety-day line is 2026-08-22, the oldest day with a run.
const OLDEST_RUN_WAKE = "2026-11-20";
// The day the artifacts were recorded. Thirty days back is 2026-09-05, inside the last page: ten artifacts from 2026-08-22 to 2026-08-24.
const ARTIFACT_WAKE = "2026-10-05";
const ARTIFACT_LINE = "2026-09-05";

const RUNS = "workflow-runs";
const ARTIFACTS = "workflow-artifacts";
const LEFTOVERS = "leftover-workflow-runs";
type CollectionName = typeof RUNS | typeof ARTIFACTS | typeof LEFTOVERS;

const REPOSITORY_CREATED = { "": repositoryCreated("2026-08-20T10:00:00Z") };
// None on or before 2026-08-21, 43 on or before 2026-08-22: the oldest day with a run is the 22nd.
const HALVING = { [countThrough("2026-08-21")]: { total_count: 0, workflow_runs: [] }, [countThrough("2026-08-22")]: { total_count: 43, workflow_runs: [] } };
const JULY = ["01", "02", "03", "04", "05", "06", "07"].map(date => `2026-07-${date}`);
const JULY_REPLIES = Object.assign({}, ...JULY.map((day, index) => dayPages(day, runsOfDay(day, 3, (index + 1) * 100))));
const EIGHTY_TWENTY_TWO = runsOfDay("2026-08-22", 43, 500);
const idsOf = (world: readonly { id: number }[]): string[] => world.map(item => String(item.id));
const world = oldestFirstArtifacts();
const the = (count: number): string[] => idsOf(world.slice(0, count));

afterEach(removeCheckouts);

function policyFor(name: CollectionName, changes: Record<string, unknown> = {}): CollectionTaskPolicy {
  const policy = TaskPolicySchema.parse({ ...committed.get(name), ...changes });
  if (policy.kind !== "collection") throw new Error("a collection declaration");
  return policy;
}

type Setup = Readonly<{ github: ReturnType<typeof serveGithub>; context: TaskContext; events: ReturnType<typeof recordGardenerEvents>["events"]; run: () => Promise<Pass> }>;

async function setup(root: string, name: CollectionName, today: string, replies: ServeOptions, changes: Record<string, unknown> = {}): Promise<Setup> {
  const context = await buildTaskContext(root, FOLDERS, [], { policy: policyFor(name, changes), today });
  const github = serveGithub(replies);
  const { emit, events } = recordGardenerEvents();
  const task = createCollectionPruneTask({ emit, catalog, env: ENVIRONMENT, run: github.run });
  return { github, context, events, run: () => task(context) };
}

// The row the shard would file for this pass, so the pass is held to the contract of the record it ends up in.
function rowOf(pass: Pass, context: TaskContext): CollectionPruneRow {
  const policy = context.policy as CollectionTaskPolicy;
  return CollectionPruneRowSchema.parse({
    version: "2026-10-09", date: context.today, task: policy.collection, run_id: context.run_id, attempt: context.attempt, job: context.job, shard: context.shard,
    since: pass.since, until: pass.until, max_deletes_per_run: pass.ceiling, dry_run: pass.dry_run, candidates_seen: pass.seen, selected: pass.selected,
    deleted: pass.taken.length, bytes_freed: pass.bytes_freed, stopped_because: pass.stopped_because, fault: pass.fault, recovered: pass.recovered,
    resume_from: pass.resume_from, handled_through: pass.handled_through, duration_ms: 0, work_ended_at: `${context.today}T00:41:00Z`,
    cone_bytes: null, downloaded_bytes: null, fold_dry_run: null, folded_days: null, folded_files: null, folded_months: null,
  });
}

const WHOLE_RUNS_DAY: ServeOptions = { answers: { ...REPOSITORY_CREATED, ...HALVING, ...dayPages("2026-08-22", EIGHTY_TWENTY_TWO) } };
const artifactReplies = (worldOfArtifacts = world): ServeOptions => ({ answers: { ...REPOSITORY_CREATED, ...artifactPages(worldOfArtifacts) } });
const stoppedBy = async (running: Promise<Pass>): Promise<PruneInterruptedError> => {
  const stopped = await running.catch((error: unknown) => error);
  expect(stopped).toBeInstanceOf(PruneInterruptedError);
  return stopped as PruneInterruptedError;
};

describe("the declarations the one task serves", () => {
  test("both collections ship as declarations named for them, dry by default and owning nothing in the repository", () => {
    for (const name of [ARTIFACTS, RUNS] as const) {
      const policy = committed.get(name);
      expect(policy?.kind).toBe("collection");
      expect((policy as CollectionTaskPolicy).collection).toBe(name);
      expect([policy?.dry_run, policy?.owns]).toEqual([true, []]);
    }
  });

  test("leftover runs ship live, under a ceiling, owning and reading nothing in the repository", () => {
    const policy = committed.get(LEFTOVERS);

    expect([policy?.dry_run, policy?.max_deletes_per_run, policy?.owns, policy?.reads]).toEqual([false, 50, [], []]);
  });

  test.each([...PrunableCollectionSchema.options])("the collection %s in the vocabulary is served: a word served with nothing would report success and do nothing", async name => {
    const replies = { answers: { ...artifactReplies().answers, ...leftoverAnswers({ listed: [], onMain: [".github/workflows/ci.yml"], branches: ["main"] }) } };
    const ran = await setup(await makeFolder(), name, WAKE, replies);

    const pass = await ran.run();

    expect(pass.collection).toBe(name);
    expect(ran.github.read.length).toBeGreaterThan(0);
  });

  test("a declaration of another kind is refused by the kind it is", async () => {
    const context = await buildTaskContext(await makeFolder(), FOLDERS, [], { policy: committed.get("traces") as TaskPolicy, today: WAKE });
    const task = createCollectionPruneTask({ emit: recordGardenerEvents().emit, catalog, env: ENVIRONMENT, run: serveGithub().run });

    await expect(task(context)).rejects.toThrow("the collection task was handed a retention declaration");
  });
});

describe("the artifacts, walked from the oldest end", () => {
  test("a first walk asks the repository, then reads the last page and one more, and takes what the line holds, oldest first", async () => {
    const { github, run, events } = await setup(await makeFolder(), ARTIFACTS, ARTIFACT_WAKE, artifactReplies());

    const pass = await run();

    expect(github.read).toEqual(["", ...[1, 4, 3].map(artifactAddress)]);
    expect(github.removed).toEqual([]);
    expect([pass.collection, pass.dry_run, pass.until]).toEqual([ARTIFACTS, true, ARTIFACT_LINE]);
    expect(pass.taken).toEqual(the(10));
    expect(pass.written).toEqual([]);
    expect([pass.seen, pass.stopped_because, pass.handled_through]).toEqual([10, "exhausted", ARTIFACT_LINE]);
    expect(dataOf(events(), "gardener_window_chosen")).toEqual({ severity: "info", collection: ARTIFACTS, since: null, until: ARTIFACT_LINE, ceiling: 50, dry_run: true, mark: "2026-08-19" });
  });

  test("a walk from a mark passes over the artifacts its mark handled, and does not ask the repository", async () => {
    const root = await makeFolder();
    await fileRecord(root, "2026-10-04", { task: ARTIFACTS, handled_through: "2026-08-22", until: "2026-09-04" });
    const { github, run } = await setup(root, ARTIFACTS, ARTIFACT_WAKE, artifactReplies());

    const pass = await run();

    expect(github.read).toEqual([1, 4, 3].map(artifactAddress));
    expect(pass.taken).toEqual(idsOf(world.slice(6, 10)));
    expect(pass.handled_through).toBe(ARTIFACT_LINE);
  });

  test("a live pass whose ceiling stops it inside a day keeps the day before: seven go, only the 22nd is whole", async () => {
    const { github, run } = await setup(await makeFolder(), ARTIFACTS, ARTIFACT_WAKE, artifactReplies(), { dry_run: false, max_deletes_per_run: 7 });

    const pass = await run();

    expect(github.removed).toEqual(the(7).map(id => `actions/artifacts/${id}`));
    expect([pass.stopped_because, pass.resume_from, pass.handled_through]).toEqual(["ceiling", the(8)[7]!, "2026-08-22"]);
  });

  test("a member GitHub will not delete is on the record, and its neighbours are gone", async () => {
    const [one, two, three] = the(3);
    const replies = { ...artifactReplies(), refusing: { [`actions/artifacts/${two}`]: 422 } };
    const { github, run, context } = await setup(await makeFolder(), ARTIFACTS, ARTIFACT_WAKE, replies, { dry_run: false, max_deletes_per_run: 3 });

    const row = rowOf(await run(), context);

    expect(github.removed).toEqual([`actions/artifacts/${one}`, `actions/artifacts/${three}`]);
    expect(row.recovered).toEqual([{ note: "not-deletable", subject: two! }]);
    expect([row.deleted, row.selected, row.stopped_because, row.fault]).toEqual([2, 4, "ceiling", null]);
  });

  test("a page out of order sends the pass through every page and keeps its mark: the next pass starts where this one did", async () => {
    const root = await makeFolder();
    await fileRecord(root, "2026-10-04", { task: ARTIFACTS, handled_through: "2026-08-21", until: "2026-09-04" });
    const moved = oldestFirstArtifacts();
    moved[12] = { ...moved[12]!, created_at: "2026-09-23T00:05:00Z" };
    const { github, run } = await setup(root, ARTIFACTS, ARTIFACT_WAKE, artifactReplies(moved));

    const pass = await run();

    expect(github.read).toEqual([1, 4, 3, 2].map(artifactAddress));
    expect([pass.seen, pass.taken]).toEqual([313, the(10)]);
    expect(pass.handled_through).toBe("2026-08-21");
  });

  test("a count that grows between two reads keeps the mark", async () => {
    const root = await makeFolder();
    await fileRecord(root, "2026-10-04", { task: ARTIFACTS, handled_through: "2026-08-21", until: "2026-09-04" });
    const grown = { answers: { ...artifactReplies().answers, [artifactAddress(3)]: { total_count: 314, artifacts: [...world].reverse().slice(200, 300) } } };
    const { run } = await setup(root, ARTIFACTS, ARTIFACT_WAKE, grown);

    const pass = await run();

    expect(pass.taken).toEqual(the(10));
    expect(pass.handled_through).toBe("2026-08-21");
  });

  test("a page that is not the documented shape stops the pass failed as a defect, taking nothing and quoting nothing it read", async () => {
    const answers = { ...artifactReplies().answers, [artifactAddress(3)]: { total_count: 313, artifacts: [{ id: 5, created_at: "2026-09-16T00:00:00Z", name: "ghp_secretvalue" }] } };
    const { github, run } = await setup(await makeFolder(), ARTIFACTS, ARTIFACT_WAKE, { answers }, { dry_run: false });

    const stopped = await stoppedBy(run());

    expect(stopped.cause).toBeInstanceOf(GithubPageRefused);
    expect([stopped.so_far.taken, stopped.so_far.stopped_because, stopped.so_far.fault]).toEqual([[], "failed", "raised"]);
    expect(github.removed).toEqual([]);
    expect(stopped.message).not.toContain("ghp_secretvalue");
  });
});

describe("the leftover runs of workflows the trunk no longer has, on branches that are gone", () => {
  const CI = ".github/workflows/ci.yml";
  const PROBE = ".github/workflows/probe.yml";
  const world = {
    listed: [CI, "dynamic/pages/pages-build-deployment", PROBE],
    onMain: [CI],
    branches: ["main", "probe/live"],
  };
  const PROBE_RUNS = [
    branchRun(31, "probe/gone"),
    branchRun(32, "probe/live"),
    branchRun(33, "main"),
    branchRun(34, "probe/gone", { status: "in_progress" }),
    branchRun(35, "probe/gone", { head_repository: { id: 2 } }),
    branchRun(36, "probe/gone", { head_repository: null }),
    branchRun(37, "probe/gone", { created_at: `${WAKE}T00:05:00Z` }),
    branchRun(38, "probe/older"),
  ];
  const replies = (changes: Record<string, unknown> = {}): ServeOptions => ({ answers: { ...leftoverAnswers({ ...world, runs: { 3: PROBE_RUNS } }), ...changes } });

  test("deletes only ended runs of a stray workflow, from a deleted branch of this repository, made before today", async () => {
    const { github, run, context } = await setup(await makeFolder(), LEFTOVERS, WAKE, replies());

    const row = rowOf(await run(), context);

    expect(github.removed).toEqual(["actions/runs/31", "actions/runs/38"]);
    expect(github.read).toEqual([workflowsAddress, mainWorkflowsAddress, branchesAddress(), workflowRunsAddress(3)]);
    expect([row.deleted, row.since, row.until, row.stopped_because, row.handled_through]).toEqual([2, null, "2026-09-17", "exhausted", null]);
  });

  test("reads every page of branches, so a branch named on a later page keeps its runs", async () => {
    const fullPage = Array.from({ length: 100 }, (_unused, index) => ({ name: index === 0 ? "main" : `b${index}` }));
    const { github, run } = await setup(await makeFolder(), LEFTOVERS, WAKE, replies({
      [branchesAddress()]: fullPage, [branchesAddress(2)]: [{ name: "probe/gone" }, { name: "probe/live" }],
    }));

    await run();

    expect(github.removed).toEqual(["actions/runs/38"]);
  });

  test("with every listed workflow on main, reads no branch and no run", async () => {
    const answers = leftoverAnswers({ ...world, listed: [CI] });
    const { github, run } = await setup(await makeFolder(), LEFTOVERS, WAKE, { answers });

    const pass = await run();

    expect(github.read).toEqual([workflowsAddress, mainWorkflowsAddress]);
    expect([pass.seen, pass.stopped_because]).toEqual([0, "exhausted"]);
  });

  test.each([
    ["the trunk lists no workflow file", { [mainWorkflowsAddress]: [] }],
    ["the branches listed do not name the trunk", { [branchesAddress()]: [{ name: "probe/live" }] }],
  ])("deletes nothing when %s", async (_case, changes) => {
    const { github, run } = await setup(await makeFolder(), LEFTOVERS, WAKE, replies(changes));

    const stopped = await stoppedBy(run());

    expect(stopped.cause).toBeInstanceOf(TaskInputError);
    expect(github.removed).toEqual([]);
  });
});

describe("the runs, walked a UTC day at a time from the task's own mark", () => {
  test("a pass from a mark searches the day after it first, and every day after it once, up to the line's own day", async () => {
    const root = await makeFolder();
    await fileRecord(root, "2026-10-03", { handled_through: "2026-06-30" });
    const { github, run } = await setup(root, RUNS, ORACLE_WAKE, { answers: JULY_REPLIES });

    const pass = await run();

    expect(github.read[0]).toBe("actions/runs?created=2026-07-01T00:00:00Z..2026-07-01T23:59:59Z&per_page=100&page=1");
    expect(github.read).toEqual(JULY.slice(0, 6).map(day => searchAddress(daySpan(day))));
    expect([pass.stopped_because, pass.handled_through]).toEqual(["exhausted", "2026-07-06"]);
  });

  test("with GitHub answering 503 the pass is deferred and its mark does not move: nothing inside the wake asks again", async () => {
    const root = await makeFolder();
    await fileRecord(root, "2026-10-03", { handled_through: "2026-06-30" });
    const { github, run, context } = await setup(root, RUNS, ORACLE_WAKE, { answers: JULY_REPLIES, refusing: { [searchAddress(daySpan("2026-07-01"))]: 503 } });

    const stopped = await stoppedBy(run());
    const row = rowOf(stopped.so_far, context);

    expect(github.read).toEqual([searchAddress(daySpan("2026-07-01"))]);
    expect([row.stopped_because, row.fault]).toEqual(["deferred", "api-unavailable"]);
    expect([row.handled_through, row.resume_from, row.deleted]).toEqual(["2026-06-30", null, 0]);
  });

  describe("on the oldest day with a run, which holds more than one search returns", () => {
    const CROWDED = crowdedDayAnswers("2026-08-22", { 3: 2, 5: 3, 8: 38 });
    const WHOLE_DAY = [searchAddress(daySpan("2026-08-22")), ...Array.from({ length: 24 }, (_unused, hour) => searchAddress(hourSpan("2026-08-22", hour)))];

    test("a day counted over a thousand is searched by the hour and passed after the last", async () => {
      const root = await makeFolder();
      await fileRecord(root, "2026-11-19", { handled_through: "2026-08-21" });
      const { github, run } = await setup(root, RUNS, OLDEST_RUN_WAKE, { answers: CROWDED });

      const pass = await run();

      expect(github.read).toEqual(WHOLE_DAY);
      expect([pass.taken.length, pass.handled_through]).toEqual([43, "2026-08-22"]);
    });

    test("a live pass stopped inside a day searched by the hour keeps the day before, and read past where it stopped", async () => {
      const root = await makeFolder();
      await fileRecord(root, "2026-11-19", { handled_through: "2026-08-21", dry_run: false });
      const { github, run } = await setup(root, RUNS, OLDEST_RUN_WAKE, { answers: CROWDED }, { dry_run: false, max_deletes_per_run: 5 });

      const pass = await run();

      expect(github.removed).toHaveLength(5);
      expect([pass.stopped_because, pass.handled_through]).toEqual(["ceiling", "2026-08-21"]);
      expect(github.read.at(-1)).toBe(searchAddress(hourSpan("2026-08-22", 8)));
    });
  });

  test("a live pass whose ceiling stops it inside a day leaves the mark on the day before: the next pass reads the day again for the rest", async () => {
    const root = await makeFolder();
    await fileRecord(root, "2026-11-19", { handled_through: "2026-08-21", dry_run: false });
    const { github, run } = await setup(root, RUNS, OLDEST_RUN_WAKE, { answers: dayPages("2026-08-22", EIGHTY_TWENTY_TWO) }, { dry_run: false, max_deletes_per_run: 2 });

    const pass = await run();

    expect(github.removed).toEqual(EIGHTY_TWENTY_TWO.slice(0, 2).map(run => `actions/runs/${run.id}`));
    expect([pass.stopped_because, pass.handled_through]).toEqual(["ceiling", "2026-08-21"]);
  });

  test("a dry pass counts the rest of its day so the next wake moves on: it names two, counts the other 41, and its mark moves to the day", async () => {
    const root = await makeFolder();
    await fileRecord(root, "2026-11-19", { handled_through: "2026-08-21" });
    const { github, run } = await setup(root, RUNS, OLDEST_RUN_WAKE, { answers: dayPages("2026-08-22", EIGHTY_TWENTY_TWO) }, { max_deletes_per_run: 2 });

    const pass = await run();

    expect(github.removed).toEqual([]);
    expect([pass.taken.length, pass.selected]).toEqual([2, 43]);
    expect([pass.stopped_because, pass.handled_through]).toEqual(["ceiling", "2026-08-22"]);
  });

  test("a live pass ignores a mark a dry run wrote: a day a dry run reported is a day nothing deleted", async () => {
    // Started from 2026-06-30 it would search 2026-07-01 first. With no live mark it asks the repository, which was created after the line.
    const root = await makeFolder();
    await fileRecord(root, "2026-10-03", { handled_through: "2026-06-30" });
    const { github, run } = await setup(root, RUNS, ORACLE_WAKE, { answers: { ...JULY_REPLIES, ...REPOSITORY_CREATED } }, { dry_run: false });

    const pass = await run();

    expect(github.read).toEqual([""]);
    expect(pass.handled_through).toBe("2026-07-06");
  });

  test("with no mark and a repository newer than the line, no page of runs is read", async () => {
    const { github, run } = await setup(await makeFolder(), RUNS, ORACLE_WAKE, { answers: REPOSITORY_CREATED });

    const pass = await run();

    expect(github.read).toEqual([""]);
    expect([pass.stopped_because, pass.seen, pass.handled_through]).toEqual(["exhausted", 0, "2026-07-06"]);
  });

  test("with no mark the first walk starts on the oldest day the halving finds, from recorded counts", async () => {
    const answers = { ...REPOSITORY_CREATED, ...HALVING, ...dayPages("2026-08-22", EIGHTY_TWENTY_TWO) };
    const { github, run } = await setup(await makeFolder(), RUNS, OLDEST_RUN_WAKE, { answers });

    const pass = await run();

    expect(github.read).toEqual(["", countThrough("2026-08-21"), countThrough("2026-08-22"), searchAddress(daySpan("2026-08-22"))]);
    expect([pass.taken.length, pass.handled_through]).toEqual([43, "2026-08-22"]);
    expect(pass.bytes_freed).toBe(0);
  });

  test("a run newer than the line in a recorded page is still refused: GitHub's own filter is never what keeps a delete safe", async () => {
    // GitHub answering the search for 2026-08-21 with the runs it made on 2026-08-22.
    const root = await makeFolder();
    await fileRecord(root, "2026-11-18", { handled_through: "2026-08-20" });
    const answers = { [searchAddress(daySpan("2026-08-21"))]: { total_count: 43, workflow_runs: EIGHTY_TWENTY_TWO } };
    const { run } = await setup(root, RUNS, "2026-11-19", { answers }, { dry_run: true });

    const pass = await run();

    expect([pass.seen, pass.selected, pass.taken]).toEqual([43, 0, []]);
    expect(pass.handled_through).toBe("2026-08-21");
  });

  test("each wake starts the day after the one its last pass handled: the mark goes round the record", async () => {
    const root = await makeFolder();
    const first = await setup(root, RUNS, ORACLE_WAKE, { answers: REPOSITORY_CREATED });
    const row = rowOf(await first.run(), first.context);
    await fileRecord(root, row.date, row);

    const second = await setup(root, RUNS, "2026-10-05", { answers: JULY_REPLIES });
    const pass = await second.run();

    expect(row.handled_through).toBe("2026-07-06");
    expect(second.github.read).toEqual([searchAddress(daySpan("2026-07-07"))]);
    expect(pass.handled_through).toBe("2026-07-07");
  });
});

describe("what a collection pass is and is not", () => {
  test.each<[CollectionName, string, ServeOptions]>([
    [ARTIFACTS, ARTIFACT_WAKE, artifactReplies()],
    [RUNS, OLDEST_RUN_WAKE, WHOLE_RUNS_DAY],
  ])("%s: a dry run names the members a live pass takes, in the order it takes them, and deletes none", async (name, today, replies) => {
    const dry = await setup(await makeFolder(), name, today, replies, { max_deletes_per_run: 5 });
    const live = await setup(await makeFolder(), name, today, replies, { max_deletes_per_run: 5, dry_run: false });

    const [named, taken] = [await dry.run(), await live.run()];

    expect(named.taken).toHaveLength(5);
    expect(named.taken).toEqual(taken.taken);
    expect([named.stopped_because, named.resume_from]).toEqual([taken.stopped_because, taken.resume_from]);
    expect(dry.github.removed).toEqual([]);
    expect(live.github.removed).toEqual(taken.taken.map(id => `actions/${name === ARTIFACTS ? "artifacts" : "runs"}/${id}`));
  });

  test.each<[CollectionName, Record<string, unknown>, ServeOptions]>([
    [ARTIFACTS, {}, artifactReplies()],
    [ARTIFACTS, { dry_run: false }, artifactReplies()],
    [RUNS, {}, WHOLE_RUNS_DAY],
    [RUNS, { dry_run: false }, WHOLE_RUNS_DAY],
  ])("%s with %j takes GitHub ids and never reports a path of the repository as taken or written", async (name, changes, replies) => {
    const today = name === ARTIFACTS ? ARTIFACT_WAKE : OLDEST_RUN_WAKE;
    const { run, context } = await setup(await makeFolder(), name, today, replies, changes);

    const pass = await run();

    expect(pass.taken.length).toBeGreaterThan(0);
    expect(pass.taken.every(id => /^[0-9]+$/.test(id))).toBe(true);
    expect([pass.written, pass.appended]).toEqual([[], []]);
    expect(checkWrittenPathsAreOwned(pass.written, context.policy.owns)).toBe(true);
  });

  test("the token is never read: the environment answers for the repository alone", async () => {
    const github = serveGithub(artifactReplies());
    const guarded = new Proxy({ GITHUB_REPOSITORY: REPOSITORY } as Record<string, string>, {
      get: (target, key) => {
        if (key !== "GITHUB_REPOSITORY") throw new Error(`the task read ${String(key)}`);
        return target[key];
      },
      ownKeys: () => { throw new Error("the task listed its environment"); },
    });
    const context = await buildTaskContext(await makeFolder(), FOLDERS, [], { policy: policyFor(ARTIFACTS, { dry_run: false, max_deletes_per_run: 3 }), today: ARTIFACT_WAKE });

    const pass = await createCollectionPruneTask({ emit: recordGardenerEvents().emit, catalog, env: guarded, run: github.run })(context);

    expect(pass.taken).toHaveLength(3);
  });

  test("a token the environment holds is in no call, no event and no pass", async () => {
    const secret = "ghs_secretvalue0123456789";
    const github = serveGithub({ ...artifactReplies(), refusing: { [`actions/artifacts/${the(2)[1]}`]: 422 } });
    const { emit, events } = recordGardenerEvents();
    const context = await buildTaskContext(await makeFolder(), FOLDERS, [], { policy: policyFor(ARTIFACTS, { dry_run: false, max_deletes_per_run: 3 }), today: ARTIFACT_WAKE });
    const env = { GITHUB_REPOSITORY: REPOSITORY, GITHUB_TOKEN: secret, GH_TOKEN: secret };

    const pass = await createCollectionPruneTask({ emit, catalog, env, run: github.run })(context);

    expect(JSON.stringify([github.calls, events(), pass])).not.toContain(secret);
  });

  test("without a named repository the task fails by the variable to set, before it asks GitHub anything", async () => {
    const github = serveGithub(artifactReplies());
    const context = await buildTaskContext(await makeFolder(), FOLDERS, [], { policy: policyFor(ARTIFACTS), today: WAKE });

    const refused = await createCollectionPruneTask({ emit: recordGardenerEvents().emit, catalog, env: {}, run: github.run })(context).catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(TaskInputError);
    expect((refused as Error).message).toContain("GITHUB_REPOSITORY");
    expect(github.calls).toEqual([]);
  });

  test("a repository that is not account/name is refused before it is put in an address", async () => {
    const github = serveGithub(artifactReplies());
    const context = await buildTaskContext(await makeFolder(), FOLDERS, [], { policy: policyFor(ARTIFACTS), today: WAKE });

    const refused = await createCollectionPruneTask({ emit: recordGardenerEvents().emit, catalog, env: { GITHUB_REPOSITORY: "../../etc" }, run: github.run })(context).catch((error: unknown) => error);

    expect((refused as Error).message).toContain("account/name");
    expect(github.calls).toEqual([]);
  });

  test("a task built with the timeout of a real `gh` reads nothing from the environment until it runs", () => {
    const untouched = new Proxy({}, { get: () => { throw new Error("read at construction"); }, ownKeys: () => { throw new Error("listed at construction"); } });

    expect(() => createCollectionPruneTask({ emit: recordGardenerEvents().emit, catalog, env: untouched as Record<string, string>, timeoutMs: 5_000 })).not.toThrow();
  });
});
