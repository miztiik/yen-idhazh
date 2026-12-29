/** What do the rewrite owner's runs leave on origin when another writer pushes while it works, or when a push's fate is unknown? */
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { HISTORY_CONTROL_BUNDLE } from "../src/name-history-control-bundle";
import { readOperationBundle } from "./build-control-evidence";
import { buildMeasuredRoot, removeCheckoutRoots } from "./build-gardener-service";
import { CHECKPOINT, MANIFEST, REAL_GIT_TIMEOUT_MS, shellPath } from "./build-history-repository";
import type { HistoryFixture } from "./build-history-repository";
import {
  besideCodeRoot, buildAgedSteps, buildCodeRoot, buildOwnedHistory, commitInRacer, CONTROL_ID, MEASURED, pushRacerOnEachRecord,
  runHistoryOwner, TODAY,
} from "./drive-history-owner";
import { describeMain, onOrigin } from "./drive-main-history-squash";

const OWNER_TIMEOUT_MS = REAL_GIT_TIMEOUT_MS + 180_000;
const SQUASH_SUBJECT = "squash-main-history: squash commits older than 60 days";
const RECORD_SUBJECT = `squash-main-history: record ${TODAY}`;
const stamp = (day: string | null): string => `{\n  "last_run": ${JSON.stringify(day)},\n  "version": "2026-12-06"\n}\n`;

let fixture: HistoryFixture | undefined;
afterEach(async () => {
  await fixture?.close();
  fixture = undefined;
});
afterAll(removeCheckoutRoots);

/** An owned history with another writer's commits in a clone of origin, the next one pushed each time the run records. */
async function buildRacedHistory(commits: readonly Readonly<Record<string, string>>[], policy: Record<string, unknown> = {}) {
  const owned = await buildOwnedHistory(buildAgedSteps({ policy }));
  fixture = owned.fixture;
  const racer = await owned.fixture.clone("racer");
  const raced: string[] = [];
  for (const files of commits) raced.push(await commitInRacer(owned.fixture, racer, files));
  await pushRacerOnEachRecord(owned.fixture, owned.dataRoot, racer, raced);
  return { ...owned, racer, raced };
}

const originTip = async (held: HistoryFixture) => (await held.onOrigin(["rev-parse", "main"])).trim();
const originCheckpoint = (held: HistoryFixture) => held.onOrigin(["show", `main:${CHECKPOINT}`]);

/** The squash task's row in the measured bundle of `root`, admitted by the reader that the verifier uses. */
const readSquashRow = async (root: string) =>
  (await readOperationBundle(root, HISTORY_CONTROL_BUNDLE, "history", "squash-main-history", CONTROL_ID)).task?.row;

describe("a commit another writer lands while the run works", () => {
  test("is refused by the lease, and the squash rebuilt on the new tip keeps it", async () => {
    const { fixture: held, dataRoot, tip, racer, raced } = await buildRacedHistory([
      { "docs/raced.md": "raced\n", [MANIFEST]: '{"rows": 2}\n' },
    ]);
    const received = join(held.root, "received.log");
    await held.writeHook(held.origin, "pre-receive", `while read old new ref; do echo "$old $new" >> "${shellPath(received)}"; done`);

    const owner = await runHistoryOwner("rewrite", held, await buildCodeRoot(), besideCodeRoot(dataRoot));

    const chain = await describeMain(held, onOrigin(held));
    expect(chain.map(commit => commit.subject)).toEqual([SQUASH_SUBJECT, "a recent change", "a racing change", RECORD_SUBJECT]);
    const [root, , replayed, recorded] = chain;
    expect(owner).toMatchObject({
      stdout: `history rewritten tip_before=${raced[0]} tip=${recorded!.sha} root=${root!.sha} collapsed_commits=3 pushes=2 stale_branches=0\n`, exitCode: 0,
    });
    // The other writer's push first, then this run's one push that reached origin, on the lease of the new tip.
    expect((await readFile(received, "utf8")).trim().split("\n")).toEqual([`${tip} ${raced[0]}`, `${raced[0]} ${recorded!.sha}`]);
    const original = (await describeMain(held, ["-C", racer])).at(-1)!;
    const { author, authored, committer, committed, tree } = original;
    expect(replayed).toMatchObject({ author, authored, committer, committed, tree });
    // The record on top changes the checkpoint and adds the pass's one Gardener row, and nothing else.
    const changed = (await held.onOrigin(["diff", "--name-only", replayed!.sha, recorded!.sha])).split("\n").filter(Boolean);
    expect(changed.filter(path => path !== CHECKPOINT)).toEqual([expect.stringMatching(/^state\/raw\/gardener\/\d{4}\/\d{2}\/\d{2}\/[0-9a-f-]{36}\.parquet$/)]);
    expect(changed).toContain(CHECKPOINT);
    expect(await originCheckpoint(held)).toBe(stamp(TODAY));
    expect((await held.git(dataRoot, ["rev-parse", "HEAD"])).trim()).toBe(recorded!.sha);
  }, OWNER_TIMEOUT_MS);

  test("on every push, measured, ends pushes-exhausted with exit 1, no stamp and an error row", async () => {
    const root = await buildMeasuredRoot();
    const { fixture: held, dataRoot, raced } = await buildRacedHistory(
      [{ "docs/raced.md": "raced once\n" }, { "docs/raced.md": "raced twice\n" }], { push_attempts: 2 },
    );

    const owner = await runHistoryOwner("rewrite", held, root, besideCodeRoot(dataRoot), MEASURED);

    expect(owner).toMatchObject({ stdout: `history pushes-exhausted tip_read=${raced[0]} tip_now=${raced[1]} pushes=2\n`, exitCode: 1 });
    expect(await originTip(held)).toBe(raced[1]!);
    expect(await originCheckpoint(held)).toBe(stamp(null));
    expect(await readSquashRow(root)).toMatchObject({ outcome: "error", host_unit_id: null });
  }, OWNER_TIMEOUT_MS);
});

describe("a push whose fate cannot be learned", () => {
  test("measured, is UNCONFIRMED with exit 2, nothing stamped and an error row", async () => {
    const root = await buildMeasuredRoot();
    const { fixture: held, dataRoot, tip } = await buildOwnedHistory();
    fixture = held;
    await held.writeHook(held.origin, "pre-receive", "exit 1");
    // Once the push has started, origin's address is changed to a place that does not exist, so the run's own look at origin fails too.
    const nowhere = pathToFileURL(join(held.root, "nowhere.git")).href;
    await held.writeHook(join(dataRoot, ".git"), "pre-push", `cat >/dev/null\ngit remote set-url origin "${nowhere}"`);

    const owner = await runHistoryOwner("rewrite", held, root, besideCodeRoot(dataRoot), MEASURED);

    const candidate = (await held.git(dataRoot, ["rev-parse", "HEAD"])).trim();
    expect(owner).toMatchObject({ stdout: "", last: `UNCONFIRMED ${candidate}`, exitCode: 2 });
    expect(await originTip(held)).toBe(tip);
    expect(await originCheckpoint(held)).toBe(stamp(null));
    expect(await readSquashRow(root)).toMatchObject({ outcome: "error", host_unit_id: null });
  }, OWNER_TIMEOUT_MS);
});
