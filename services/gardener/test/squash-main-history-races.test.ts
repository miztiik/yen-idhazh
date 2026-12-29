/** What does the rewrite do when main moves while it works, or when the push fails for another reason? */
import { afterEach, describe, expect, test } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { HistoryPushUnconfirmed } from "../src/push-main-history";
import { HistoryGitFailure } from "../src/run-history-git";
import {
  AT_THE_CUT, CHECKPOINT, FIRST_COMMIT_FILES, HISTORY_TODAY, HistoryFixture, MANIFEST, REAL_GIT_TIMEOUT_MS, shellPath,
} from "./build-history-repository";
import type { Step } from "./build-history-repository";
import { describeMain, onOrigin, runHistory } from "./drive-main-history-squash";

// Boundary, one commit above it to recreate, and a root a month before the cut.
const OLD_AND_RECENT: readonly Step[] = [
  { subject: "the root", at: "2026-03-01T09:00:00Z", files: { ...FIRST_COMMIT_FILES, "docs/the-root.md": "the root\n" } },
  { subject: "an old change", at: "2026-03-10T09:00:00Z" },
  { subject: "a change at the cut", at: AT_THE_CUT },
  { subject: "a recent change", at: "2026-05-01T09:00:00Z" },
];
const NOTHING_OLD: readonly Step[] = [
  { subject: "the root", at: "2026-05-01T09:00:00Z", files: { ...FIRST_COMMIT_FILES } },
  { subject: "a recent change", at: "2026-06-01T09:00:00Z" },
];
const SQUASH_SUBJECT = "squash-main-history: squash commits older than 60 days";
const RECORD_SUBJECT = `squash-main-history: record ${HISTORY_TODAY}`;
const stamp = (day: string | null): string => `{\n  "last_run": ${JSON.stringify(day)},\n  "version": "2026-12-06"\n}\n`;

let fixture: HistoryFixture;
afterEach(() => fixture?.close());

async function build(steps: readonly Step[]): Promise<string> {
  fixture = await HistoryFixture.create();
  await fixture.publish(steps);
  return fixture.clone("job");
}

// Another run's commits, built in a clone of origin and left there to be pushed. `at` makes each one distinct.
async function buildRacer(names: readonly string[]): Promise<{ racer: string; shas: readonly string[] }> {
  const racer = await fixture.clone("racer");
  await fixture.importIntoClone(racer, names.map((subject, index) => ({
    subject, at: `2026-06-14T09:00:0${index}Z`,
    files: { "docs/raced.md": `${subject}\n`, [MANIFEST]: `{"rows": ${index + 2}}\n`, [CHECKPOINT]: stamp("2026-06-14") },
  })));
  return { racer, shas: names.map(name => fixture.shas.get(name)!) };
}

// A `pre-push` hook runs after the program rebuilt its candidate and read the tip for the lease, but before
// that candidate reaches origin: the moment a lease exists for. It pushes the next of the racer's commits each
// time git runs it, so its count is the number of pushes the program made.
async function raceBeforeEveryPush(job: string, racer: string, shas: readonly string[]): Promise<() => Promise<number>> {
  const counter = join(fixture.root, "pushes.count");
  const choose = shas.map((sha, index) => `${index + 1}) sha=${sha} ;;`).join(" ");
  await fixture.writeHook(join(job, ".git"), "pre-push", [
    "cat >/dev/null",
    "unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_PREFIX",
    `cd "${shellPath(racer)}" || exit 1`,
    `n=$(cat "${shellPath(counter)}" 2>/dev/null || echo 0)`,
    "n=$((n + 1))",
    `echo "$n" > "${shellPath(counter)}"`,
    `case "$n" in ${choose} *) sha=${shas.at(-1)} ;; esac`,
    'git push --quiet origin "$sha:refs/heads/main"',
  ].join("\n"));
  return async () => Number((await readFile(counter, "utf8")).trim());
}

async function logPushesReceived(): Promise<string> {
  const received = join(fixture.root, "received.log");
  await fixture.writeHook(fixture.origin, "pre-receive", `while read old new ref; do echo "$old $new $ref" >> "${shellPath(received)}"; done`);
  return received;
}

describe("a commit that lands after the tip was read", () => {
  test("is refused by the lease and kept by the squash redone on the new tip", async () => {
    const job = await build(OLD_AND_RECENT);
    const tip = fixture.shas.get("a recent change")!;
    const { racer, shas } = await buildRacer(["a run pushed meanwhile"]);
    const raced = shas[0]!;
    // The tip the squash is redone on is named in a command too, and a file named like it must not matter.
    await writeFile(join(job, raced), "named like a commit\n");
    const received = await logPushesReceived();
    const pushed = await raceBeforeEveryPush(job, racer, [raced]);

    const { result, events } = await runHistory(fixture, job);

    const after = await describeMain(fixture, onOrigin(fixture));
    expect(after.map(commit => commit.subject)).toEqual([SQUASH_SUBJECT, "a recent change", "a run pushed meanwhile", RECORD_SUBJECT]);
    const [replayed, recorded] = [after[2]!, after[3]!];
    expect(replayed.sha).not.toBe(raced);
    expect(replayed.tree).toBe((await fixture.onOrigin(["rev-parse", `${raced}^{tree}`])).trim());
    // The record is made from the new tip's copy of the checkpoint, so what the other run changed is kept.
    expect((await fixture.onOrigin(["diff", "--name-only", replayed.sha, recorded.sha])).trim()).toBe(CHECKPOINT);
    expect(await fixture.onOrigin(["show", `main:${CHECKPOINT}`])).toBe(stamp(HISTORY_TODAY));
    expect(await fixture.onOrigin(["show", `main:${MANIFEST}`])).toBe('{"rows": 2}\n');

    expect(result).toMatchObject({ status: "rewritten", tip_before: raced, tip: recorded.sha, pushes: 2 });
    expect(await pushed()).toBe(2);
    expect(events.filter(event => event.event === "push-refused")).toEqual([{ event: "push-refused", read: tip, now: raced, retry_after_seconds: 0 }]);
    expect(events).toContainEqual({ event: "pass-started", push: 2, of: 3, tip: raced });
    // What origin was asked, in order: the other run's push, then the first push of this run, then its second.
    // The first carried the lease on the tip read before anything was rewritten, whatever origin held when the
    // push started; the second carried the new tip the squash was redone on.
    const asked = (await readFile(received, "utf8")).trim().split("\n").map(line => line.split(" "));
    expect(asked.map(([old]) => old)).toEqual([tip, tip, raced]);
    expect([asked[0]![1], asked[2]![1]]).toEqual([raced, recorded.sha]);
    expect(asked[1]![1]).not.toBe(raced);
    expect(asked.every(([, , ref]) => ref === "refs/heads/main")).toBe(true);
  }, REAL_GIT_TIMEOUT_MS);

  test("leaves a run whose every push is refused unrecorded, with the other writer's commits on main", async () => {
    const job = await build(OLD_AND_RECENT);
    const tip = fixture.shas.get("a recent change")!;
    const { racer, shas } = await buildRacer(["raced 1", "raced 2"]);
    const pushed = await raceBeforeEveryPush(job, racer, shas);

    const { result, events } = await runHistory(fixture, job, { policy: { push_attempts: 2, push_retry_delay_seconds: 1 } });

    // Two pushes and no third, because the declaration says two: each was refused, so the other writer's commits are all main holds.
    expect(result).toEqual({ status: "pushes-exhausted", tip_read: shas[0]!, tip_now: shas[1]!, pushes: 2 });
    expect(await pushed()).toBe(2);
    expect(events.filter(event => event.event === "push-refused")).toEqual([
      { event: "push-refused", read: tip, now: shas[0]!, retry_after_seconds: 1 },
      { event: "push-refused", read: shas[0]!, now: shas[1]!, retry_after_seconds: null },
    ]);
    expect((await fixture.onOrigin(["rev-parse", "main"])).trim()).toBe(shas[1]!);
    expect((await fixture.onOrigin(["log", "--format=%s", `${tip}..main`])).trim().split("\n")).toEqual(["raced 2", "raced 1"]);
    expect(await fixture.onOrigin(["show", `main:${CHECKPOINT}`])).toBe(stamp("2026-06-14"));
  }, REAL_GIT_TIMEOUT_MS);

  test("is refused as it always was when there is one push and main moved before it", async () => {
    const job = await build(OLD_AND_RECENT);
    const tip = fixture.shas.get("a recent change")!;
    const { racer, shas } = await buildRacer(["a run pushed meanwhile"]);
    const raced = shas[0]!;
    await fixture.git(racer, ["push", "--quiet", "origin", `${raced}:refs/heads/main`]);

    const { result, events } = await runHistory(fixture, job, { policy: { push_attempts: 1 } });

    expect(result).toEqual({ status: "pushes-exhausted", tip_read: tip, tip_now: raced, pushes: 1 });
    expect(events).toContainEqual({ event: "push-refused", read: tip, now: raced, retry_after_seconds: null });
    expect((await fixture.onOrigin(["rev-parse", "main"])).trim()).toBe(raced);
    expect(await fixture.onOrigin(["show", `main:${CHECKPOINT}`])).toBe(stamp("2026-06-14"));
  }, REAL_GIT_TIMEOUT_MS);

  test("costs a wake with nothing old enough one more pass, recorded on top of the winner", async () => {
    const job = await build(NOTHING_OLD);
    const { racer, shas } = await buildRacer(["a run pushed meanwhile"]);
    const raced = shas[0]!;
    await fixture.git(racer, ["push", "--quiet", "origin", `${raced}:refs/heads/main`]);

    const { result } = await runHistory(fixture, job);

    expect(result).toMatchObject({ status: "recorded-without-rewrite", tip_before: raced, pushes: 2 });
    const after = await describeMain(fixture, onOrigin(fixture));
    expect(after.map(commit => commit.subject)).toEqual(["the root", "a recent change", "a run pushed meanwhile", RECORD_SUBJECT]);
    expect(after[2]!.sha).toBe(raced);
    expect(await fixture.onOrigin(["show", `main:${CHECKPOINT}`])).toBe(stamp(HISTORY_TODAY));
  }, REAL_GIT_TIMEOUT_MS);
});

describe("a push that does not succeed for another reason", () => {
  test("is a landed push when origin already holds the candidate, whatever git reported", async () => {
    const job = await build(NOTHING_OLD);
    // The push is made once more from inside the hook, as a retried request would, before the program's own
    // push finds the lease expired and reports it failed.
    await fixture.writeHook(join(job, ".git"), "pre-push", "cat >/dev/null\ngit push --quiet --no-verify --force origin HEAD:refs/heads/main");

    const { result, diagnostics } = await runHistory(fixture, job);

    const after = await describeMain(fixture, onOrigin(fixture));
    expect(result).toMatchObject({ status: "recorded-without-rewrite", tip: after.at(-1)!.sha, pushes: 1 });
    expect(after.at(-1)!.subject).toBe(RECORD_SUBJECT);
    expect(diagnostics.join("")).not.toBe("");
  }, REAL_GIT_TIMEOUT_MS);

  test("is unconfirmed, naming the candidate, when the push fails and origin cannot be read afterwards", async () => {
    const job = await build(NOTHING_OLD);
    const tip = fixture.shas.get("a recent change")!;
    await fixture.writeHook(fixture.origin, "pre-receive", "exit 1");
    // Once the push has started, origin's address is changed to a place that does not exist, so the program's own look at origin fails too.
    const nowhere = pathToFileURL(join(fixture.root, "nowhere.git")).href;
    await fixture.writeHook(join(job, ".git"), "pre-push", `cat >/dev/null\ngit remote set-url origin "${nowhere}"`);

    const failure = await runHistory(fixture, job).then(() => null, (error: unknown) => error);

    expect(failure).toBeInstanceOf(HistoryPushUnconfirmed);
    const candidate = (await fixture.git(job, ["rev-parse", "HEAD"])).trim();
    expect(failure).toMatchObject({ name: "HistoryPushUnconfirmed", candidate });
    expect((failure as HistoryPushUnconfirmed).pushExitCode).not.toBe(0);
    expect((failure as Error).message).toContain(candidate);
    expect((await fixture.onOrigin(["rev-parse", "main"])).trim()).toBe(tip);
  }, REAL_GIT_TIMEOUT_MS);

  test("throws the subcommand and the code, and gives git's own words to the log only", async () => {
    const job = await build(NOTHING_OLD);
    const tip = fixture.shas.get("a recent change")!;
    await fixture.writeHook(fixture.origin, "pre-receive", 'echo "planted: the remote says no" >&2\nexit 1');
    const diagnostics: string[] = [];

    const failure = await runHistory(fixture, job, { diagnostics }).then(() => null, (error: unknown) => error);

    expect(failure).toBeInstanceOf(HistoryGitFailure);
    expect(failure).toMatchObject({ name: "HistoryGitFailure", subcommand: "push" });
    expect((failure as Error).message).toBe(`git push failed with exit code ${(failure as HistoryGitFailure).exitCode}`);
    expect(diagnostics.join("")).toContain("planted: the remote says no");
    expect((await fixture.onOrigin(["rev-parse", "main"])).trim()).toBe(tip);
  }, REAL_GIT_TIMEOUT_MS);
});
