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
  ENVIRONMENT, REPOSITORY, artifactAddress, artifactPages, oldestFirstArtifacts, repositoryCreated, serveGithub,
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
// The day the artifacts were recorded. Thirty days back is 2026-09-05, inside the last page: ten artifacts from 2026-08-22 to 2026-08-24.
const ARTIFACT_WAKE = "2026-10-05";
const ARTIFACT_LINE = "2026-09-05";

const ARTIFACTS = "workflow-artifacts";
type CollectionName = typeof ARTIFACTS;

const REPOSITORY_CREATED = { "": repositoryCreated("2026-08-20T10:00:00Z") };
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

const artifactReplies = (worldOfArtifacts = world): ServeOptions => ({ answers: { ...REPOSITORY_CREATED, ...artifactPages(worldOfArtifacts) } });
const stoppedBy = async (running: Promise<Pass>): Promise<PruneInterruptedError> => {
  const stopped = await running.catch((error: unknown) => error);
  expect(stopped).toBeInstanceOf(PruneInterruptedError);
  return stopped as PruneInterruptedError;
};

describe("the declarations the one task serves", () => {
  test("the collection ships as a declaration named for it, dry by default and owning nothing in the repository", () => {
    const policy = committed.get(ARTIFACTS) as CollectionTaskPolicy;

    expect([policy.kind, policy.collection]).toEqual(["collection", ARTIFACTS]);
    expect([policy.dry_run, policy.owns]).toEqual([true, []]);
  });

  test.each([...PrunableCollectionSchema.options])("the collection %s in the vocabulary is served: a word served with nothing would report success and do nothing", async name => {
    const ran = await setup(await makeFolder(), name, WAKE, artifactReplies());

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

  test("each wake starts from the mark the last pass wrote on its row: the mark goes round the record", async () => {
    const root = await makeFolder();
    const first = await setup(root, ARTIFACTS, ARTIFACT_WAKE, artifactReplies());
    const row = rowOf(await first.run(), first.context);
    await fileRecord(root, row.date, row);

    const second = await setup(root, ARTIFACTS, "2026-10-06", artifactReplies());
    const pass = await second.run();

    expect(row.handled_through).toBe(ARTIFACT_LINE);
    expect(second.github.read).toEqual([1, 4, 3].map(artifactAddress));
    expect([pass.taken, pass.handled_through]).toEqual([[], "2026-09-06"]);
  });
});

describe("what a collection pass is and is not", () => {
  test("a dry run names the members a live pass takes, in the order it takes them, and deletes none", async () => {
    const dry = await setup(await makeFolder(), ARTIFACTS, ARTIFACT_WAKE, artifactReplies(), { max_deletes_per_run: 5 });
    const live = await setup(await makeFolder(), ARTIFACTS, ARTIFACT_WAKE, artifactReplies(), { max_deletes_per_run: 5, dry_run: false });

    const [named, taken] = [await dry.run(), await live.run()];

    expect(named.taken).toHaveLength(5);
    expect(named.taken).toEqual(taken.taken);
    expect([named.stopped_because, named.resume_from]).toEqual([taken.stopped_because, taken.resume_from]);
    expect(dry.github.removed).toEqual([]);
    expect(live.github.removed).toEqual(taken.taken.map(id => `actions/artifacts/${id}`));
  });

  test.each([{}, { dry_run: false }])("with %j, takes GitHub ids and never reports a path of the repository as taken or written", async changes => {
    const { run, context } = await setup(await makeFolder(), ARTIFACTS, ARTIFACT_WAKE, artifactReplies(), changes);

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
