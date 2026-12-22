/** Which checkouts, declarations and recordings does the rewrite refuse before it pushes, and what does a refusal leave out? */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GardenerDeclarationRefusal } from "../src/declare-gardener-refusals";
import { recordCorpusCheckpoint } from "../src/record-corpus-checkpoint";
import { rewriteCorpusHistory } from "../src/rewrite-corpus-history";
import {
  CHECKPOINT, FIRST_COMMIT_FILES, HISTORY_NOW_MS, HISTORY_TODAY, HistoryFixture, PUBLICATION_IDENTITY, REAL_GIT_TIMEOUT_MS, shellPath,
} from "./build-history-repository";
import type { Step } from "./build-history-repository";
import { declareHistory, runHistory } from "./drive-corpus-history";

// What a fetched page might say, planted where a refusal would quote it; and the part of it nothing we report may hold.
const FETCHED = "Breaking: click https://example.invalid/now";
const PLANTED = "example.invalid";

// Nothing is old enough, so a run reaches its recorder after two git commands.
const NOTHING_OLD: readonly Step[] = [
  { subject: "the root", at: "2026-05-01T09:00:00Z", files: { ...FIRST_COMMIT_FILES, "docs/the-root.md": "the root\n" } },
  { subject: "a recent change", at: "2026-06-01T09:00:00Z" },
];

let fixture: HistoryFixture | undefined;
afterEach(async () => {
  await fixture?.close();
  fixture = undefined;
});

async function build(steps: readonly Step[] = NOTHING_OLD): Promise<{ fixture: HistoryFixture; job: string; tip: string }> {
  fixture = await HistoryFixture.create();
  await fixture.publish(steps);
  return { fixture, job: await fixture.clone("job"), tip: fixture.shas.get(steps.at(-1)!.subject)! };
}

async function expectNothingPushed(held: HistoryFixture, tip: string): Promise<void> {
  expect((await held.onOrigin(["rev-parse", "main"])).trim()).toBe(tip);
}

describe("a declaration that is not live", () => {
  test.each(["paused", "retired"] as const)("%s rewrites nothing, and no git command runs", async status => {
    const root = await mkdtemp(join(tmpdir(), "gd7a-no-repo-"));
    try {
      const result = await rewriteCorpusHistory({
        // Not a repository: a git command here would fail, so a clean answer proves none was run.
        repo: join(root, "nothing"), policy: declareHistory({ lifecycle_status: status }), today: HISTORY_TODAY,
        recordRun: () => Promise.reject(new Error("a refused run must not record")),
      });
      expect(result).toEqual({ status: "refused", reason: "task-not-active", pushes: 0, commit: null, error_type: null });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("a day that is not a UTC day is a mistake of the caller, thrown and never a refusal", async () => {
    const check = rewriteCorpusHistory({
      repo: ".", policy: declareHistory(), today: "2026-02-30", recordRun: () => Promise.resolve([]), now: () => HISTORY_NOW_MS,
    });
    await expect(check).rejects.toThrow(RangeError);
  });
});

describe("a checkout that cannot be rewritten", () => {
  test.each([
    ["dirty", "dirty-tree"],
    ["detached", "head-detached"],
    ["another-branch", "wrong-branch"],
  ] as const)("a %s checkout is refused before anything moves", async (state, reason) => {
    const { fixture: held, job, tip } = await build();
    if (state === "dirty") await writeFile(join(job, "docs", "the-root.md"), "an edit nobody committed\n");
    else if (state === "detached") await held.git(job, ["checkout", "--quiet", "--detach"]);
    else await held.git(job, ["checkout", "--quiet", "-b", "elsewhere"]);

    const { result, events } = await runHistory(held, job);

    expect(result).toEqual({ status: "refused", reason, pushes: 0, commit: null, error_type: null });
    expect(events).toEqual([]);
    expect((await held.git(job, ["rev-parse", "HEAD"])).trim()).toBe(tip);
    await expectNothingPushed(held, tip);
  }, REAL_GIT_TIMEOUT_MS);

  test("an untracked file is not a change a rewrite would lose", async () => {
    const { fixture: held, job } = await build();
    await writeFile(join(job, "docs", "untracked.md"), "not committed, and not tracked\n");

    expect((await runHistory(held, job)).result.status).toBe("recorded-without-rewrite");
  }, REAL_GIT_TIMEOUT_MS);
});

describe("a commit above the boundary that cannot be recreated", () => {
  test("refuses the run by its id before the branch moves, and quotes nothing it held", async () => {
    fixture = await HistoryFixture.create();
    await fixture.publish([
      { subject: "the root", at: "2026-03-01T09:00:00Z", files: { ...FIRST_COMMIT_FILES } },
      { subject: "an old change", at: "2026-03-10T09:00:00Z" },
    ]);
    const old = fixture.shas.get("an old change")!;
    const tree = (await fixture.onOrigin(["rev-parse", `${old}^{tree}`])).trim();
    // A commit with an author and no committer: git keeps it, and no replay can reproduce it.
    const broken = `tree ${tree}\nparent ${old}\nauthor A <a@example.invalid> 1778000000 +0000\n\n${FETCHED}\n`;
    const bad = (await fixture.onOrigin(["hash-object", "-t", "commit", "-w", "--stdin", "--literally"], { input: broken })).trim();
    await fixture.onOrigin(["update-ref", "refs/heads/main", bad]);
    const job = await fixture.clone("job");
    const diagnostics: string[] = [];

    const { result, recorded } = await runHistory(fixture, job, { diagnostics });

    expect(result).toEqual({ status: "refused", reason: "replay-refused", pushes: 0, commit: bad, error_type: null });
    expect(recorded).toEqual([]);
    expect(JSON.stringify(result) + diagnostics.join("")).not.toContain(PLANTED);
    expect((await fixture.git(job, ["rev-parse", "HEAD"])).trim()).toBe(bad);
    await expectNothingPushed(fixture, bad);
  }, REAL_GIT_TIMEOUT_MS);
});

describe("a run it cannot record", () => {
  test("names the type of what the recorder threw and never what it said", async () => {
    const { fixture: held, job, tip } = await build();
    const diagnostics: string[] = [];

    const { result } = await runHistory(held, job, { diagnostics, recordRun: () => Promise.reject(new TypeError(FETCHED)) });

    expect(result).toEqual({ status: "refused", reason: "record-failed", pushes: 0, commit: null, error_type: "TypeError" });
    expect(JSON.stringify(result) + diagnostics.join("")).not.toContain(PLANTED);
    await expectNothingPushed(held, tip);
  }, REAL_GIT_TIMEOUT_MS);

  test("refuses a checkpoint the contract refuses, without exposing what it holds", async () => {
    const stamp = `${JSON.stringify({ last_run: null, version: "2026-12-06", unknown: FETCHED })}\n`;
    const { fixture: held, job, tip } = await build([...NOTHING_OLD, { subject: "a stamp the contract refuses", at: "2026-06-02T09:00:00Z", files: { [CHECKPOINT]: stamp } }]);
    const diagnostics: string[] = [];

    const { result } = await runHistory(held, job, { diagnostics });

    expect(result).toMatchObject({ status: "refused", reason: "record-failed", pushes: 0, commit: null });
    expect((result as { error_type: string }).error_type).toMatch(/^_?\$?Zod/);
    expect(JSON.stringify(result) + diagnostics.join("")).not.toContain(PLANTED);
    await expectNothingPushed(held, tip);
  }, REAL_GIT_TIMEOUT_MS);

  test.each([
    ["a file outside the folders it owns", ["config/data-delivery.json"]],
    ["a path that climbs out of them", ["corpus/../config/data-delivery.json"]],
    ["a folder that only starts like one it owns", ["corpus-other/file.json"]],
  ] as const)("refuses a recorder that wrote %s", async (_label, written) => {
    const { fixture: held, job, tip } = await build();

    const { result } = await runHistory(held, job, { recordRun: () => Promise.resolve(written) });

    expect(result).toEqual({ status: "refused", reason: "record-wrote-unowned-path", pushes: 0, commit: null, error_type: null });
    await expectNothingPushed(held, tip);
  }, REAL_GIT_TIMEOUT_MS);
});

describe("an identity the checkout cannot supply", () => {
  test("is refused by file and rule, never the text it held, before anything is rewritten or recorded", async () => {
    const broken = JSON.stringify({ name: PUBLICATION_IDENTITY.name, email: FETCHED });
    const { fixture: held, job, tip } = await build([...NOTHING_OLD, { subject: "an invalid publication config", at: "2026-06-02T09:00:00Z", files: { "config/data-delivery.json": broken } }]);
    const diagnostics: string[] = [];
    let recorded = 0;

    const failure = await runHistory(held, job, { diagnostics, recordRun: () => { recorded += 1; return Promise.resolve([]); } })
      .then(() => null, (error: unknown) => error);

    expect(failure).toBeInstanceOf(GardenerDeclarationRefusal);
    expect(failure).toMatchObject({ file: "config/data-delivery.json", rule: "invalid_format@email" });
    expect(recorded).toBe(0);
    expect((failure as Error).message + diagnostics.join("")).not.toContain(PLANTED);
    await expectNothingPushed(held, tip);
    expect((await held.onOrigin(["show", `main:${CHECKPOINT}`])).trim()).toContain('"last_run": null');
  }, REAL_GIT_TIMEOUT_MS);
});

describe("a checkpoint the recorder cannot date", () => {
  test.each([
    ["is not JSON", `never, see ${FETCHED}\n`, "not-json"],
    ["holds no last_run", `${JSON.stringify({ version: FETCHED })}\n`, "last-run-missing"],
  ] as const)("%s, and is refused by its file and rule before anything is pushed", async (_label, text, rule) => {
    const { fixture: held, job, tip } = await build([...NOTHING_OLD, { subject: "a stamp with no day", at: "2026-06-02T09:00:00Z", files: { [CHECKPOINT]: text } }]);
    const diagnostics: string[] = [];

    const failure = await runHistory(held, job, { diagnostics }).then(() => null, (error: unknown) => error);

    expect(failure).toBeInstanceOf(GardenerDeclarationRefusal);
    expect(failure).toMatchObject({ file: CHECKPOINT, rule });
    expect((failure as Error).message + diagnostics.join("")).not.toContain(PLANTED);
    await expectNothingPushed(held, tip);
  }, REAL_GIT_TIMEOUT_MS);
});

describe("a run the caller stops", () => {
  // Everything here is old enough to collapse, so a pass that started anyway would move the checkout.
  const OLD: readonly Step[] = [
    { subject: "the root", at: "2026-03-01T09:00:00Z", files: { ...FIRST_COMMIT_FILES } },
    { subject: "an old change", at: "2026-03-10T09:00:00Z" },
    { subject: "a recent change", at: "2026-05-01T09:00:00Z" },
  ];

  async function countReceived(held: HistoryFixture): Promise<() => Promise<number>> {
    const received = join(held.root, "received.log");
    await held.writeHook(held.origin, "pre-receive", `cat >> "${shellPath(received)}"`);
    return async () => readFile(received, "utf8").then(text => text.split("\n").filter(Boolean).length, () => 0);
  }

  test("starts no pass once it is stopped", async () => {
    const { fixture: held, job, tip } = await build(OLD);
    const received = await countReceived(held);
    const stopper = new AbortController();
    stopper.abort();

    const failure = await runHistory(held, job, { signal: stopper.signal }).then(() => null, (error: unknown) => error);

    expect(failure).toMatchObject({ name: "AbortError" });
    expect((await held.git(job, ["rev-parse", "HEAD"])).trim()).toBe(tip);
    expect(await received()).toBe(0);
  }, REAL_GIT_TIMEOUT_MS);

  test("pushes nothing when it is stopped while it records", async () => {
    const { fixture: held, job, tip } = await build(OLD);
    const received = await countReceived(held);
    const stopper = new AbortController();

    const failure = await runHistory(held, job, {
      signal: stopper.signal,
      recordRun: context => {
        stopper.abort();
        return recordCorpusCheckpoint(context);
      },
    }).then(() => null, (error: unknown) => error);

    expect(failure).toMatchObject({ name: "AbortError" });
    expect(await received()).toBe(0);
    await expectNothingPushed(held, tip);
  }, REAL_GIT_TIMEOUT_MS);
});
