/** Does the squash of main's history collapse exactly the old history, keep every later commit whole, and record the run? */
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { recordSquashRow } from "../src/record-squash-row";
import type { MainHistorySquashRequest } from "../src/squash-main-history";
import {
  AT_THE_CUT, CHECKPOINT, FIRST_COMMIT_FILES, HISTORY_NOW_MS, HISTORY_TODAY, HistoryFixture, JUST_AFTER_THE_CUT, MANIFEST,
  PUBLICATION_IDENTITY, REAL_GIT_TIMEOUT_MS, shellPath,
} from "./build-history-repository";
import type { Step } from "./build-history-repository";
import { plantGarden, readShardRecord } from "./build-shard-garden";
import { describeMain, inCheckout, onOrigin, runHistory, withProcessEnvironment } from "./drive-main-history-squash";
import { removeCheckouts } from "./make-checkout";

afterAll(removeCheckouts);

// Six commits either side of the cut: the root a month before it, the boundary at it.
const SIX_COMMITS: readonly Step[] = [
  { subject: "the root", at: "2026-03-01T09:00:00Z", files: { ...FIRST_COMMIT_FILES, "docs/the-root.md": "the root\n" } },
  { subject: "an old change", at: "2026-03-10T09:00:00Z" },
  { subject: "a change at the cut", at: AT_THE_CUT },
  { subject: "a change just after the cut", at: JUST_AFTER_THE_CUT },
  { subject: "a recent change", at: "2026-05-01T09:00:00Z" },
  { subject: "a harvest", at: "2026-06-01T09:00:00Z", files: { [MANIFEST]: '{"rows": 1}\n' } },
];
const SQUASH_SUBJECT = "squash-main-history: squash commits older than 60 days";
const RECORD_SUBJECT = `squash-main-history: record ${HISTORY_TODAY}`;
const PUBLISHER = `${PUBLICATION_IDENTITY.name} <${PUBLICATION_IDENTITY.email}>`;
const STAMPED_TODAY = `{\n  "last_run": "${HISTORY_TODAY}",\n  "version": "2026-12-06"\n}\n`;

let fixture: HistoryFixture;
afterEach(() => fixture?.close());

async function build(steps: readonly Step[]): Promise<string> {
  fixture = await HistoryFixture.create();
  await fixture.publish(steps);
  return fixture.clone("job");
}

const subjectsOf = (commits: readonly { subject: string }[]): string[] => commits.map(commit => commit.subject);

/** The job's row recorder over the committed registry, with the paths it filed. */
async function fileRows() {
  const garden = await plantGarden();
  const filed: string[] = [];
  const recordRow: MainHistorySquashRequest["recordRow"] = async ({ repo, today, policy }, pass) => {
    const identity = { run_id: `${today}-17`, attempt: 1, shard: 0, revision: "d".repeat(40), today };
    const paths = await recordSquashRow({ repoRoot: repo, configRoot: join(garden, "config"), identity }, policy, pass);
    filed.push(...paths);
    return paths;
  };
  return { recordRow, garden, filed };
}

describe("a wake with history older than the cut", () => {
  test("collapses what is at or before the cut into one root and recreates every later commit as it was", async () => {
    const job = await build(SIX_COMMITS);
    const before = await describeMain(fixture, inCheckout(job));
    const received = join(fixture.root, "received.log");
    await fixture.writeHook(fixture.origin, "pre-receive", `while read old new ref; do echo "$old $new $ref" >> "${shellPath(received)}"; done`);
    // What a runner or a git hook leaves in the environment must reach no command of the rewrite.
    const inherited = {
      GIT_AUTHOR_NAME: "Inherited Author", GIT_AUTHOR_EMAIL: "inherited-author@example.invalid",
      GIT_COMMITTER_NAME: "Inherited Committer", GIT_COMMITTER_EMAIL: "inherited-committer@example.invalid",
      GIT_DIR: join(fixture.root, "nowhere"), GIT_INDEX_FILE: join(fixture.root, "no-index"),
    };
    // A file in the working tree named like a commit's id must not make a command that names the commit ambiguous.
    for (const sha of [fixture.shas.get("a change at the cut")!, before.at(-1)!.sha]) await writeFile(join(job, sha), "named like a commit\n");

    const { result, events, diagnostics } = await withProcessEnvironment(inherited, () => runHistory(fixture, job));

    const after = await describeMain(fixture, onOrigin(fixture));
    expect(subjectsOf(after)).toEqual([SQUASH_SUBJECT, "a change just after the cut", "a recent change", "a harvest", RECORD_SUBJECT]);
    const [root, afterTheCut, recent, harvest, recorded] = [after[0]!, after[1]!, after[2]!, after[3]!, after[4]!];
    const original = (subject: string) => before.find(commit => commit.subject === subject)!;
    expect(root.parents).toEqual([]);
    expect(root.tree).toBe(original("a change at the cut").tree);
    // The root keeps the boundary's author date, so the next squash can reach past it.
    expect(root.authored).toBe(original("a change at the cut").authored);
    for (const replayed of [afterTheCut, recent, harvest]) {
      const was = original(replayed.subject);
      expect([replayed.tree, replayed.author, replayed.authored, replayed.committer, replayed.committed])
        .toEqual([was.tree, was.author, was.authored, was.committer, was.committed]);
    }
    expect([afterTheCut.parents, recent.parents, harvest.parents, recorded.parents])
      .toEqual([[root.sha], [afterTheCut.sha], [recent.sha], [harvest.sha]]);
    expect(harvest.tree).toBe(before.at(-1)!.tree);
    for (const made of [root, recorded]) {
      expect([made.author, made.committer]).toEqual([PUBLISHER, PUBLISHER]);
      expect(Date.parse(made.committed)).toBe(HISTORY_NOW_MS);
    }
    expect(Date.parse(recorded.authored)).toBe(HISTORY_NOW_MS);
    expect((await fixture.onOrigin(["diff", "--name-only", harvest.sha, recorded.sha])).trim()).toBe(CHECKPOINT);
    expect(await fixture.onOrigin(["show", `main:${CHECKPOINT}`])).toBe(STAMPED_TODAY);
    const reachable = await fixture.onOrigin(["rev-list", "main"]);
    for (const gone of ["the root", "an old change", "a change at the cut"]) expect(reachable).not.toContain(original(gone).sha);

    expect(result).toEqual({
      status: "rewritten", tip_before: before.at(-1)!.sha, tip: recorded.sha, root: root.sha, collapsed_commits: 3, pushes: 1,
      stale_branches: [],
    });
    expect(events).toContainEqual({ event: "boundary-resolved", day: "2026-04-16", boundary: original("a change at the cut").sha });
    expect(events).toContainEqual({ event: "collapsed", commits: 3, root: root.sha });
    // The one push carried a lease on the tip read before anything was rewritten.
    expect((await readFile(received, "utf8")).trim().split("\n")).toEqual([`${before.at(-1)!.sha} ${recorded.sha} refs/heads/main`]);
    // Git's own words about the push reached the sink, and no error held them.
    expect(diagnostics.join("")).not.toBe("");
  }, REAL_GIT_TIMEOUT_MS);

  test("reads the cut off author dates, so a second squash a cadence later still finds history to collapse", async () => {
    // What a first squash leaves: every committer date is the day of the squash, and only the author dates are old.
    const squashed = "2026-06-15T12:00:00Z";
    const job = await build([
      { subject: SQUASH_SUBJECT, at: AT_THE_CUT, committedAt: squashed, files: { ...FIRST_COMMIT_FILES, "docs/the-root.md": "the root\n" } },
      { subject: "a change just after the cut", at: JUST_AFTER_THE_CUT, committedAt: squashed },
      { subject: "a recent change", at: "2026-05-01T09:00:00Z", committedAt: squashed },
      { subject: "a harvest", at: "2026-06-01T09:00:00Z", committedAt: squashed, files: { [MANIFEST]: '{"rows": 1}\n' } },
      { subject: RECORD_SUBJECT, at: squashed, files: { [CHECKPOINT]: STAMPED_TODAY } },
      { subject: "a change after the first squash", at: "2026-06-20T09:00:00Z" },
    ]);

    const { result } = await runHistory(fixture, job, { today: "2026-07-15" });

    expect(result).toMatchObject({ status: "rewritten", collapsed_commits: 3 });
    expect(subjectsOf(await describeMain(fixture, onOrigin(fixture)))).toEqual([
      SQUASH_SUBJECT, "a harvest", RECORD_SUBJECT, "a change after the first squash", "squash-main-history: record 2026-07-15",
    ]);
  }, REAL_GIT_TIMEOUT_MS);

  test("names the branches that still hold the history it dropped, and only those", async () => {
    // Both side branches are cut before the squash; `live` is a history of its own, made after the cut.
    const job = await build([
      ...SIX_COMMITS,
      { subject: "an experiment", at: "2026-06-02T09:00:00Z", branch: "experiment/old", from: "an old change" },
      { subject: "a live snapshot", at: "2026-06-10T09:00:00Z", branch: "live" },
    ]);

    const { result } = await runHistory(fixture, job);

    expect(result).toMatchObject({ status: "rewritten", stale_branches: ["experiment/old"] });
  }, REAL_GIT_TIMEOUT_MS);

  test("files one row for the pass in the Gardener's record, committed and pushed with the checkpoint", async () => {
    const job = await build(SIX_COMMITS);
    const { recordRow, garden, filed } = await fileRows();

    await runHistory(fixture, job, { recordRow });

    const [record] = filed;
    expect((await fixture.onOrigin(["diff", "--name-only", "main~1", "main"])).split("\n").filter(Boolean).sort())
      .toEqual([CHECKPOINT, record!].sort());
    const [held] = await readShardRecord(garden, record!, job);
    expect(held?.row).toMatchObject({
      date: HISTORY_TODAY, task: "squash-main-history", job: "history", shard: 0, run_id: `${HISTORY_TODAY}-17`,
      candidates_seen: 6, selected: 3, deleted: 3, stopped_because: "exhausted", dry_run: false,
      until: "2026-04-15", handled_through: "2026-04-15", work_ended_at: "2026-06-15T12:00:00Z",
    });
  }, REAL_GIT_TIMEOUT_MS);

  test("files a row that took nothing when nothing was old enough", async () => {
    const job = await build([
      { subject: "the root", at: "2026-05-01T09:00:00Z", files: { ...FIRST_COMMIT_FILES } },
      { subject: "a recent change", at: "2026-06-01T09:00:00Z" },
    ]);
    const { recordRow, garden, filed } = await fileRows();

    await runHistory(fixture, job, { recordRow });

    const [held] = await readShardRecord(garden, filed[0]!, job);
    expect(held?.row).toMatchObject({ candidates_seen: 2, selected: 0, deleted: 0 });
  }, REAL_GIT_TIMEOUT_MS);

  test("is not pulled past newer work by a commit that was authored long before it landed", async () => {
    const job = await build([
      { subject: "the root", at: "2026-03-01T09:00:00Z", files: { ...FIRST_COMMIT_FILES } },
      { subject: "an old change", at: "2026-03-10T09:00:00Z" },
      { subject: "a recent change", at: "2026-05-01T09:00:00Z" },
      { subject: "an old change that landed late", at: "2026-03-05T09:00:00Z" },
      { subject: "the newest change", at: "2026-06-01T09:00:00Z" },
    ]);

    await runHistory(fixture, job);

    expect(subjectsOf(await describeMain(fixture, onOrigin(fixture)))).toEqual([
      SQUASH_SUBJECT, "a recent change", "an old change that landed late", "the newest change", RECORD_SUBJECT,
    ]);
  }, REAL_GIT_TIMEOUT_MS);

  test("recreates a merge above the boundary with the exact tree it was committed with, its identities and its dates", async () => {
    const author = { name: "Historical Author", email: "historical-author@example.invalid" };
    const committer = { name: "Historical Committer", email: "historical-committer@example.invalid" };
    const job = await build([
      { subject: "the root", at: "2026-03-01T09:00:00Z", files: { ...FIRST_COMMIT_FILES, "docs/line.md": "first\n" } },
      { subject: "an old change", at: "2026-03-10T09:00:00Z" },
      { subject: "the side's line", at: "2026-05-02T09:00:00Z", branch: "side", from: "an old change", files: { "docs/line.md": "side\n" } },
      { subject: "main's line", at: "2026-05-01T09:00:00Z", from: "an old change", files: { "docs/line.md": "main\n" } },
      // A merge that resolved its conflict and carried a change of its own, so its tree is in neither parent.
      {
        subject: "a merge with a change", at: "2026-05-03T09:00:00Z", committedAt: "2026-05-04T10:00:00Z", author, committer,
        from: "main's line", merge: ["the side's line"], files: { "docs/line.md": "both\n", "docs/only-the-merge.md": "made by the merge\n" },
      },
      { subject: "the newest change", at: "2026-06-01T09:00:00Z" },
    ]);
    const before = await describeMain(fixture, inCheckout(job));

    const { result } = await runHistory(fixture, job);

    const after = await describeMain(fixture, onOrigin(fixture));
    expect(result).toMatchObject({ status: "rewritten", collapsed_commits: 2 });
    expect(subjectsOf(after)).toEqual([SQUASH_SUBJECT, "main's line", "a merge with a change", "the newest change", RECORD_SUBJECT]);
    const merge = after[2]!;
    const was = before.find(commit => commit.subject === "a merge with a change")!;
    expect(was.parents).toHaveLength(2);
    expect(merge.parents).toEqual([after[1]!.sha]);
    expect([merge.tree, merge.author, merge.authored, merge.committer, merge.committed])
      .toEqual([was.tree, was.author, was.authored, was.committer, was.committed]);
    expect(await fixture.onOrigin(["show", "main:docs/only-the-merge.md"])).toBe("made by the merge\n");
    expect(await fixture.onOrigin(["show", "main:docs/line.md"])).toBe("both\n");
    expect(after[3]!.tree).toBe(before.at(-1)!.tree);
    expect(await fixture.onOrigin(["rev-list", "main"])).not.toContain(fixture.shas.get("the side's line")!);
  }, REAL_GIT_TIMEOUT_MS);
});

describe("a wake with nothing old enough", () => {
  test("records the run and pushes it without rewriting, and a second run that day adds nothing", async () => {
    const job = await build([
      { subject: "the root", at: "2026-05-01T09:00:00Z", files: { ...FIRST_COMMIT_FILES } },
      { subject: "a recent change", at: "2026-06-01T09:00:00Z" },
    ]);
    const tip = fixture.shas.get("a recent change")!;

    const first = await runHistory(fixture, job);

    expect(first.result).toMatchObject({ status: "recorded-without-rewrite", tip_before: tip, pushes: 1 });
    expect(first.events).toContainEqual({ event: "nothing-old-enough", day: "2026-04-16" });
    const chain = await describeMain(fixture, onOrigin(fixture));
    expect(subjectsOf(chain)).toEqual(["the root", "a recent change", RECORD_SUBJECT]);
    expect(chain[1]!.sha).toBe(tip);
    expect(await fixture.onOrigin(["show", `main:${CHECKPOINT}`])).toBe(STAMPED_TODAY);

    const second = await runHistory(fixture, await fixture.clone("same-day-job"));

    expect(second.result).toMatchObject({ status: "recorded-without-rewrite", tip_before: chain[2]!.sha, tip: chain[2]!.sha, pushes: 1 });
    expect(second.events).toContainEqual({ event: "record-unchanged" });
    expect((await describeMain(fixture, onOrigin(fixture))).at(-1)!.sha).toBe(chain[2]!.sha);
  }, REAL_GIT_TIMEOUT_MS);

  test("says what it would collapse on a dry run, and writes, records and pushes nothing", async () => {
    const job = await build([...SIX_COMMITS.slice(0, 3), { subject: "a recent change", at: "2026-05-01T09:00:00Z" }]);
    const tip = fixture.shas.get("a recent change")!;
    const stamp = await readFile(join(job, CHECKPOINT), "utf8");
    let recordings = 0;
    const recordRun = async () => {
      recordings += 1;
      return [];
    };

    const { result } = await runHistory(fixture, job, { policy: { dry_run: true }, recordRun });

    expect(result).toMatchObject({
      status: "dry-run", would_collapse: { boundary: fixture.shas.get("a change at the cut")!, commits: 3 },
    });
    // The date is the boundary's own, however this git spells a zero offset.
    expect(Date.parse((result as { would_collapse: { authored: string } }).would_collapse.authored)).toBe(Date.parse(AT_THE_CUT));
    expect(recordings).toBe(0);
    expect((await fixture.git(job, ["rev-parse", "HEAD"])).trim()).toBe(tip);
    expect(await fixture.git(job, ["status", "--porcelain"])).toBe("");
    expect(await readFile(join(job, CHECKPOINT), "utf8")).toBe(stamp);
    expect((await fixture.onOrigin(["rev-parse", "main"])).trim()).toBe(tip);

    const wide = { dry_run: true, window: { unit: "days", value: 400 } };
    expect((await runHistory(fixture, job, { policy: wide, recordRun })).result).toEqual({ status: "dry-run", would_collapse: null });
  }, REAL_GIT_TIMEOUT_MS);
});
