/** Do staged control files come to rest on main as the word each earned, by the committed identity, with nothing else landing and the checkout left as it was? Real git, a real origin that refuses or races through its own hooks. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { landControlEvidence } from "../src/land-control-evidence";
import type { ControlLandingFile } from "../src/land-control-evidence";
import { APPEND_JOB } from "../src/name-control-evidence";
import { readLandingAuthority } from "../src/read-landing-authority";
import type { LandingAuthority } from "../src/read-landing-authority";
import { stageControlEvidence } from "../src/stage-control-evidence";
import { EVIDENCE_DAY, writeNativeJobs } from "./build-append-evidence";
import type { NativeJobEvidence } from "./build-append-evidence";
import { sha256Of } from "./build-control-evidence";
import { IDENTITY, LANDING_TIMEOUT_MS, LandingWorld, SEEDED } from "./build-landing-fixture";
import type { LandingShard } from "./build-landing-fixture";
import { removeCheckouts } from "./make-checkout";

// The folder the append stages under, inside the checkout and ignored by it, as the job's own folder is.
const STAGE = "backend/var/gardener/publish/stage";
const MESSAGE = `gardener control evidence: ${EVIDENCE_DAY}`;
const DAY_FOLDER = EVIDENCE_DAY.replaceAll("-", "/");

let world: LandingWorld;
let evidence: NativeJobEvidence[];

beforeAll(async () => {
  world = await LandingWorld.create({ ...SEEDED, ".gitignore": "*.skip\nbackend/var/\n" });
  evidence = await writeNativeJobs([
    { job: "plan", attempt: 1, tasks: [{ operation: "plan", outcome: "success" }] },
    { job: "history", attempt: 1, tasks: [{ operation: "check-history-eligibility", outcome: "success" }, { operation: "squash-main-history", outcome: "success" }] },
  ]);
}, 180_000);
afterAll(async () => {
  world.close();
  await removeCheckouts();
});

// A pre-receive hook that moves main to the next of another writer's prepared commits, `refs/race/<n>` on the n-th push,
// and then refuses that push: on every try another writer lands first. It steps out of the quarantine the pushed objects
// wait in, because git refuses a ref update from inside it.
const MOVE_MAIN_THEN_REFUSE = [
  'race=$(( $(cat "$GIT_DIR/race-count" 2>/dev/null || echo 0) + 1 ))',
  'echo "$race" > "$GIT_DIR/race-count"',
  "unset GIT_QUARANTINE_PATH GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES",
  'git update-ref refs/heads/main "refs/race/$race" || exit 2',
  "exit 1",
].join("\n");

// The files of the evidence: where each lands, and the very bytes the native writers wrote.
const staged = () => evidence
  .flatMap(job => [job.openingEvidence, ...job.tasks.map(task => task.evidence)])
  .map(({ stateRoot, file }) => ({ job: "plan" as const, path: `state/${file.path}`, bytes: readFileSync(join(stateRoot, file.path)) }));
const toLand = (): ControlLandingFile[] => staged().map(({ path, bytes }) => ({ path, sha256: sha256Of(bytes) }));
const sortedPaths = () => toLand().map(file => file.path).sort();

type Append = { shard: LandingShard; revision: string; authority: LandingAuthority; stageRoot: string };

async function startAppend(options: { shard?: LandingShard; attempts?: number } = {}): Promise<Append> {
  const shard = options.shard ?? world.shard();
  const authority = await readLandingAuthority(shard.checkout, { taskKey: APPEND_JOB, ...(options.attempts === undefined ? {} : { maxPushes: options.attempts }) });
  const stageRoot = join(shard.checkout, ...STAGE.split("/"));
  await stageControlEvidence(stageRoot, staged());
  return { shard, revision: world.revisionOf(shard), authority, stageRoot };
}

const land = (append: Append, files: readonly ControlLandingFile[] = toLand()) => landControlEvidence({
  root: append.shard.checkout, stageRoot: append.stageRoot, revision: append.revision, day: EVIDENCE_DAY, files, authority: append.authority,
});

const who = `${IDENTITY.name} <${IDENTITY.email}>`;
const blobOnMain = (shard: LandingShard, path: string): string | null => {
  try { return world.git(shard.origin, "rev-parse", `main:${path}`).trim(); } catch { return null; }
};
const stagedBlob = (append: Append, path: string) => world.git(append.shard.checkout, "hash-object", "--no-filters", join(append.stageRoot, ...path.split("/"))).trim();

describe("evidence that comes to rest on main", () => {
  test("lands exactly the named files as one commit by the committed identity, and leaves the checkout's tree, index and head as they were", async () => {
    const shard = world.shard();
    // A change staged in the checkout is no part of the append, and stays staged and unchanged.
    await writeFile(join(shard.checkout, "state", "dir", "a.txt"), "changed locally\n");
    world.git(shard.checkout, "add", "--", "state/dir/a.txt");
    const checkout = () => [world.git(shard.checkout, "ls-files", "--stage"), world.git(shard.checkout, "status", "--porcelain"), world.git(shard.checkout, "rev-parse", "HEAD")];
    const before = checkout();
    const append = await startAppend({ shard });
    // Files the append does not name, under the admitted day and in another ledger, are staged beside the others and do not land.
    await stageControlEvidence(append.stageRoot, [
      { job: "plan", path: `state/raw/task-performance/${DAY_FOLDER}/not-named.parquet`, bytes: Buffer.from("not named") },
      { job: "plan", path: `state/raw/gardener/${DAY_FOLDER}/other-ledger.parquet`, bytes: Buffer.from("other ledger") },
    ]);

    const landing = await land(append);

    const tip = world.tip(shard);
    expect(landing).toEqual({ outcome: "landed", candidate: tip, base: append.revision, observed_tip: tip, push_count: 1, refusal_paths: [], refusal_count: 0 });
    expect(world.git(shard.origin, "diff", "--name-only", append.revision, "main").trim().split("\n").sort()).toEqual(sortedPaths());
    for (const { path } of toLand()) expect(blobOnMain(shard, path)).toBe(stagedBlob(append, path));
    expect(world.git(shard.origin, "log", "-1", "--format=%an <%ae>|%cn <%ce>|%s", "main").trim()).toBe(`${who}|${who}|${MESSAGE}`);
    expect(world.git(shard.origin, "rev-list", "--count", "main").trim()).toBe("2");
    expect(checkout()).toEqual(before);
  }, LANDING_TIMEOUT_MS);

  test("finds a second run of the same append already on main, and leaves the tree and the history as the first left them", async () => {
    const append = await startAppend();
    await land(append);
    const { origin } = append.shard;
    const [tip, commits, tree] = [world.tip(append.shard), world.git(origin, "rev-list", "--count", "main"), world.git(origin, "rev-parse", "main^{tree}")];

    const again = await land(append);

    expect(again).toEqual({ outcome: "already-on-main", candidate: null, base: null, observed_tip: tip, push_count: 0, refusal_paths: [], refusal_count: 0 });
    expect([world.git(origin, "rev-list", "--count", "main"), world.git(origin, "rev-parse", "main^{tree}")]).toEqual([commits, tree]);
  }, LANDING_TIMEOUT_MS);

  test("makes no commit when there is nothing to land", async () => {
    const shard = world.shard();
    const authority = await readLandingAuthority(shard.checkout, { taskKey: APPEND_JOB });
    const before = world.tip(shard);

    const landing = await landControlEvidence({
      root: shard.checkout, stageRoot: join(shard.checkout, ...STAGE.split("/")), revision: world.revisionOf(shard), day: EVIDENCE_DAY, files: [], authority,
    });

    expect(landing).toEqual({ outcome: "no-changes", candidate: null, base: null, observed_tip: null, push_count: 0, refusal_paths: [], refusal_count: 0 });
    expect(world.tip(shard)).toBe(before);
  }, LANDING_TIMEOUT_MS);

  test("still lands, by the committed identity, on a main whose history was replaced by a new root", async () => {
    const append = await startAppend();
    const { origin } = append.shard;
    const old = world.tip(append.shard);
    const replaced = world.git(origin, "commit-tree", `${old}^{tree}`, "-m", "replace history").trim();
    world.git(origin, "update-ref", "refs/heads/main", replaced, old);

    const landing = await land(append);

    const tip = world.tip(append.shard);
    expect(landing).toMatchObject({ outcome: "landed", candidate: tip, base: replaced, observed_tip: tip, push_count: 1 });
    expect(world.git(origin, "rev-list", "--parents", "-n", "1", "main").trim().split(" ")).toEqual([tip, replaced]);
    expect(world.git(origin, "log", "-1", "--format=%an <%ae>|%cn <%ce>", "main").trim()).toBe(`${who}|${who}`);
    expect(world.git(origin, "diff", "--name-only", replaced, "main").trim().split("\n").sort()).toEqual(sortedPaths());
  }, LANDING_TIMEOUT_MS);

  test("keeps the change of a tip that moved on a path the append does not touch, and lands its own on top", async () => {
    const append = await startAppend();
    const mover = world.advance(append.shard, { write: { "docs/moved.md": "another writer\n" } }, "another writer landed first");

    const landing = await land(append);

    expect(landing).toMatchObject({ outcome: "landed", base: mover, push_count: 1 });
    expect(world.onOrigin(append.shard, "docs/moved.md")).toBe("another writer\n");
    expect(world.git(append.shard.origin, "diff", "--name-only", mover, "main").trim().split("\n").sort()).toEqual(sortedPaths());
  }, LANDING_TIMEOUT_MS);
});

describe("evidence that does not come to rest on main", () => {
  test("is refused whole when main already holds other bytes at one of its identities, and the other writer's bytes stay", async () => {
    const append = await startAppend();
    const [collision, ...others] = toLand();
    if (collision === undefined) throw new Error("The evidence has files");
    const occupied = world.advance(append.shard, { write: { [collision.path]: "conflicting bytes\n" } }, "occupy an immutable control path");

    const landing = await land(append);

    expect(landing).toEqual({ outcome: "integrity-refused", candidate: null, base: null, observed_tip: occupied, push_count: 0, refusal_paths: [collision.path], refusal_count: 1 });
    expect(world.tip(append.shard)).toBe(occupied);
    expect(world.onOrigin(append.shard, collision.path)).toBe("conflicting bytes\n");
    for (const { path } of others) expect(blobOnMain(append.shard, path)).toBeNull();
  }, LANDING_TIMEOUT_MS);

  test("is refused whole when one of its files lies outside the raw-day folders of the two ledgers the append may write", async () => {
    const append = await startAppend();
    const stray = `state/raw/gardener/${DAY_FOLDER}/stray.parquet`;
    await stageControlEvidence(append.stageRoot, [{ job: "plan", path: stray, bytes: Buffer.from("stray") }]);
    const before = world.tip(append.shard);

    const landing = await land(append, [...toLand(), { path: stray, sha256: sha256Of(Buffer.from("stray")) }]);

    expect(landing).toMatchObject({ outcome: "integrity-refused", candidate: null, push_count: 0 });
    expect(world.tip(append.shard)).toBe(before);
    expect(blobOnMain(append.shard, stray)).toBeNull();
  }, LANDING_TIMEOUT_MS);

  test("is refused by main at every try, and lands nothing", async () => {
    const append = await startAppend({ attempts: 2 });
    world.hook(append.shard, "pre-receive", "exit 1");
    const before = world.tip(append.shard);

    const landing = await land(append);

    expect(landing).toMatchObject({ outcome: "refused", push_count: 2 });
    expect(world.tip(append.shard)).toBe(before);
  }, LANDING_TIMEOUT_MS);

  test("loses to other writers at every try, and lands nothing while their commits stay on main", async () => {
    const append = await startAppend({ attempts: 2 });
    const [, second] = world.race(append.shard, 2);
    world.hook(append.shard, "pre-receive", MOVE_MAIN_THEN_REFUSE);

    const landing = await land(append);

    expect(landing).toMatchObject({ outcome: "lost", push_count: 2 });
    expect(world.tip(append.shard)).toBe(second ?? "");
    for (const { path } of toLand()) expect(blobOnMain(append.shard, path)).toBeNull();
  }, LANDING_TIMEOUT_MS);

  test("fails to prepare when the checkout has no origin to fetch main from, and lands nothing", async () => {
    const append = await startAppend();
    world.git(append.shard.checkout, "remote", "remove", "origin");
    const before = world.tip(append.shard);

    const landing = await land(append);

    expect(landing).toMatchObject({ outcome: "preparation-failure", candidate: null, push_count: 0 });
    expect(world.tip(append.shard)).toBe(before);
  }, LANDING_TIMEOUT_MS);
});
