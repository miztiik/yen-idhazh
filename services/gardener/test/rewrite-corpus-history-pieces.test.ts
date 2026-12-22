/** Does each part of the rewrite keep its own contract: the git environment, the days, the paths, the identity, the push and the replay? */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkRewrittenTipTree } from "../src/check-rewritten-tip-tree";
import { checkWrittenPathsAreOwned } from "../src/check-written-paths-are-owned";
import { GardenerDeclarationRefusal } from "../src/declare-gardener-refusals";
import { cutOfDay, findCorpusHistoryBoundary } from "../src/find-corpus-history-boundary";
import { nameThrownType } from "../src/name-thrown-type";
import { pushCorpusHistory } from "../src/push-corpus-history";
import { readPublicationIdentity } from "../src/read-publication-identity";
import { formatUtcDay, readUtcDay } from "../src/read-utc-day";
import { readCommitObjects, replayHistoryAbove } from "../src/replay-history-above-boundary";
import { HistoryGitFailure, buildHistoryGitEnvironment, createHistoryGit } from "../src/run-history-git";
import type { HistoryGit } from "../src/run-history-git";
import { squashHistoryBelow } from "../src/squash-history-below-boundary";
import { HISTORY_NOW_MS, HistoryFixture, PUBLICATION_IDENTITY, REAL_GIT_TIMEOUT_MS } from "./build-history-repository";

let fixture: HistoryFixture | undefined;
let folder: string | undefined;
afterEach(async () => {
  await fixture?.close();
  if (folder !== undefined) await rm(folder, { recursive: true, force: true });
  fixture = undefined;
  folder = undefined;
});

const quietGit = (held: HistoryFixture, repo: string): HistoryGit =>
  createHistoryGit({ repo, environment: held.isolation, writeDiagnostic: () => undefined });
const MADE = { GIT_AUTHOR_NAME: "A", GIT_AUTHOR_EMAIL: "a@example.invalid", GIT_COMMITTER_NAME: "A", GIT_COMMITTER_EMAIL: "a@example.invalid" };

describe("the environment of a git command", () => {
  const machine = {
    PATH: "/usr/bin", Path: "C:\\Windows", HOME: "/home/runner", http_proxy: "http://proxy.invalid:3128", SECRET_TOKEN: "s3cret",
    GITHUB_TOKEN: "ghs_x", GIT_DIR: "/elsewhere/.git", GIT_INDEX_FILE: "/elsewhere/index", GIT_AUTHOR_NAME: "Someone", GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "core.hooksPath", GIT_CONFIG_VALUE_0: "/elsewhere/hooks", GIT_EXEC_PATH: "/elsewhere",
  };

  test("holds the few variables git needs and the fixed ones, and not one that could redirect, reconfigure or sign it", () => {
    expect(Object.keys(buildHistoryGitEnvironment(machine, {}, {})).sort()).toEqual([
      "GIT_LITERAL_PATHSPECS", "GIT_NO_LAZY_FETCH", "GIT_NO_REPLACE_OBJECTS", "GIT_TERMINAL_PROMPT", "HOME", "PATH", "Path", "http_proxy",
    ]);
  });

  test("lets a command that talks to the remote download what it lacks, and no other", () => {
    expect(buildHistoryGitEnvironment(machine, {}, { network: true }).GIT_NO_LAZY_FETCH).toBeUndefined();
    expect(buildHistoryGitEnvironment(machine, {}, { network: false }).GIT_NO_LAZY_FETCH).toBe("1");
  });

  test("takes the caller's variables over the base and the call's over both", () => {
    const environment = buildHistoryGitEnvironment(
      { HOME: "/home/runner" }, { GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "1" }, { env: { GIT_AUTHOR_NAME: "Chosen", GIT_CONFIG_NOSYSTEM: "0" } },
    );
    expect(environment).toMatchObject({ GIT_CONFIG_NOSYSTEM: "0", GIT_TERMINAL_PROMPT: "1", GIT_AUTHOR_NAME: "Chosen" });
  });

  test("refuses a caller's variable that is not a plain name and value", () => {
    expect(() => createHistoryGit({ repo: ".", environment: { "not a name": "x" } })).toThrow(RangeError);
    expect(() => createHistoryGit({ repo: ".", environment: { GIT_CONFIG_GLOBAL: "a\0b" } })).toThrow(RangeError);
  });

  test("a failed command throws its subcommand and its code, and git's words go to the sink and into no error", async () => {
    folder = await mkdtemp(join(tmpdir(), "gd7a-not-a-repo-"));
    const words: string[] = [];
    const git = createHistoryGit({
      repo: folder, environment: { GIT_CONFIG_NOSYSTEM: "1", GIT_CEILING_DIRECTORIES: tmpdir() }, writeDiagnostic: text => void words.push(text),
    });

    const failure = await git.readText({ subcommand: "rev-parse", args: ["HEAD"] }).then(() => null, (error: unknown) => error);

    expect(failure).toBeInstanceOf(HistoryGitFailure);
    expect(failure).toMatchObject({ subcommand: "rev-parse", exitCode: 128, message: "git rev-parse failed with exit code 128" });
    expect(words.join("")).toContain("not a git repository");
  }, REAL_GIT_TIMEOUT_MS);
});

describe("the cut", () => {
  test.each([
    ["2026-06-15", 60, "2026-04-16"],
    ["2026-03-01", 1, "2026-02-28"],
    ["2024-03-01", 1, "2024-02-29"],
    ["2026-01-01", 7, "2025-12-25"],
  ])("is 00:00 UTC on the day %s minus %i days: %s", (today, keepDays, day) => {
    const cut = cutOfDay(today, keepDays);
    expect(cut.day).toBe(day);
    expect(cut.seconds).toBe(Date.parse(`${day}T00:00:00Z`) / 1000);
  });

  test.each(["2026-02-30", "2026-13-01", "2026-6-1", "20260601", "0000-01-01", "yesterday", "2026-06-15T00:00:00Z"])("%s is not a UTC day", text => {
    expect(readUtcDay(text)).toBeNull();
    expect(() => cutOfDay(text, 1)).toThrow(RangeError);
  });

  test("reaching back past the first day is refused and not wrapped around", () => {
    expect(() => cutOfDay("2026-06-15", 800_000)).toThrow(RangeError);
    expect(formatUtcDay(readUtcDay("0001-01-01")!)).toBe("0001-01-01");
  });
});

describe("the paths a recorder wrote", () => {
  const rows: ReadonlyArray<readonly [readonly string[], readonly string[], boolean]> = [
    [["corpus/test-history/corpus-squash.meta.json"], ["corpus"], true],
    [["corpus"], ["corpus"], true],
    [["corpus/a.json", "docs/b.json"], ["corpus", "docs"], true],
    [[], ["corpus"], true],
    [["config/data-delivery.json"], ["corpus"], false],
    [["corpus-other/a.json"], ["corpus"], false],
    [["corpus/../config/a.json"], ["corpus"], false],
    [["/corpus/a.json"], ["corpus"], false],
    [["corpus\\a.json"], ["corpus"], false],
    [["C:/corpus/a.json"], ["corpus"], false],
    [["corpus/.git/config"], ["corpus"], false],
    [["corpus/a.json", "elsewhere/b.json"], ["corpus"], false],
  ];
  test.each(rows)("%j under %j is owned: %p", (written, owns, owned) => {
    expect(checkWrittenPathsAreOwned(written, owns)).toBe(owned);
  });
});

describe("the type of a thrown value", () => {
  test.each([
    [new TypeError("secret"), "TypeError"],
    [new (class $ZodError extends Error {})("secret"), "_ZodError"],
    ["a string", "NonErrorThrown"],
    [undefined, "NonErrorThrown"],
  ])("is spelled as an error type, with no word of what it said", (thrown, expected) => {
    expect(nameThrownType(thrown)).toBe(expected);
  });
});

describe("the publication identity", () => {
  async function writeIdentity(text: string | null): Promise<string> {
    folder = await mkdtemp(join(tmpdir(), "gd7a-identity-"));
    if (text !== null) {
      await Bun.write(join(folder, "config", "data-delivery.json"), text);
    }
    return folder;
  }

  test("is the name and email the file holds", async () => {
    expect(await readPublicationIdentity(await writeIdentity(JSON.stringify(PUBLICATION_IDENTITY)))).toEqual(PUBLICATION_IDENTITY);
  });

  test.each([
    ["no file", null, "is missing"],
    ["text that is not JSON", "{not json", "is invalid: expected only a single-line name and a valid email"],
    ["a byte-order mark", `\uFEFF${JSON.stringify(PUBLICATION_IDENTITY)}`, "is invalid: expected only a single-line name and a valid email"],
    ["a key it does not know", JSON.stringify({ ...PUBLICATION_IDENTITY, extra: 1 }), "is invalid: expected only a single-line name and a valid email"],
    ["a name with an angle bracket", JSON.stringify({ name: "A <b>", email: "a@example.test" }), "is invalid: expected only a single-line name and a valid email"],
    ["a name that starts with a space", JSON.stringify({ name: " A", email: "a@example.test" }), "is invalid: expected only a single-line name and a valid email"],
    ["a name on two lines", JSON.stringify({ name: "A\nB", email: "a@example.test" }), "is invalid: expected only a single-line name and a valid email"],
    ["an email that is not an address", JSON.stringify({ name: "A", email: "Breaking: click https://example.invalid/now" }), "is invalid: expected only a single-line name and a valid email"],
  ])("refuses %s, naming the file and our own rule", async (_label, text, rule) => {
    const failure = await readPublicationIdentity(await writeIdentity(text)).then(() => null, (error: unknown) => error);
    expect(failure).toBeInstanceOf(GardenerDeclarationRefusal);
    expect(failure).toMatchObject({ file: "config/data-delivery.json", rule });
    expect((failure as Error).message).not.toContain("example.invalid");
  });
});

describe("the boundary", () => {
  test("is the last commit of the unbroken old run, and the wakes that have none are told apart", async () => {
    const held = await HistoryFixture.create();
    fixture = held;
    await held.publish([
      { subject: "one", at: "2026-03-01T09:00:00Z", files: { "docs/a.md": "a\n" } },
      { subject: "two", at: "2026-03-10T09:00:00Z" },
      { subject: "three", at: "2026-05-01T09:00:00Z" },
    ]);
    const git = quietGit(held, await held.clone("job"));
    const [one, two, three] = [held.shas.get("one")!, held.shas.get("two")!, held.shas.get("three")!];
    const ask = (today: string, keepDays: number) => findCorpusHistoryBoundary(git, { tip: three, today, keepDays });

    expect(await ask("2026-06-15", 60)).toMatchObject({ status: "squashable", day: "2026-04-16", boundary: two, behind: 2, after: [three] });
    expect(await ask("2026-06-15", 400)).toEqual({ status: "nothing-old-enough", day: "2025-05-11" });
    // Every commit is old enough, so a squash would collapse the whole branch.
    expect(await ask("2027-01-01", 60)).toEqual({ status: "boundary-is-tip", day: "2026-11-02" });
    // The boundary is the root, which is already one commit.
    expect(await ask("2026-06-15", 102)).toEqual({ status: "already-pruned", day: "2026-03-05", boundary: one, behind: 1 });
  }, REAL_GIT_TIMEOUT_MS);
});

describe("one push", () => {
  // What the squash leaves in the job's checkout: a root holding the first harvest's tree and the second
  // recreated on it, so every commit is new and only a force can land it. Or, for a wake that squashed
  // nothing, the record of the run on top of the tip.
  async function checkout(squashed: boolean): Promise<{ held: HistoryFixture; git: HistoryGit; base: string; candidate: string }> {
    const held = await HistoryFixture.create();
    fixture = held;
    await held.publish([
      { subject: "corpus: harvest 1", at: "2026-06-01T09:00:00Z", files: { "corpus/corpus.meta.json": '{"row": 0}\n' } },
      { subject: "corpus: harvest 2", at: "2026-06-02T09:00:00Z", files: { "corpus/corpus.meta.json": '{"row": 0}\n{"row": 1}\n' } },
    ]);
    const job = await held.clone("job");
    const base = held.shas.get("corpus: harvest 2")!;
    const parent = squashed
      ? (await held.git(job, ["commit-tree", `${base}~1^{tree}`, "-m", "corpus: squash history older than 60 days"], { env: MADE })).trim()
      : base;
    const candidate = (await held.git(job, ["commit-tree", `${base}^{tree}`, "-p", parent, "-m", "corpus: pruned 2026-06-15"], { env: MADE })).trim();
    await held.git(job, ["update-ref", "refs/heads/main", candidate]);
    return { held, git: quietGit(held, job), base, candidate };
  }

  async function raceOrigin(held: HistoryFixture): Promise<string> {
    const racer = await held.clone("racer");
    await held.importIntoClone(racer, [{ subject: "a run pushed while the prune was rewriting", at: "2026-06-14T09:00:00Z", files: { "docs/unrelated.md": "a run pushed while the prune was rewriting\n" } }]);
    const raced = held.shas.get("a run pushed while the prune was rewriting")!;
    await held.git(racer, ["push", "--quiet", "origin", `${raced}:refs/heads/main`]);
    return raced;
  }

  test("refuses to force over a commit that landed while it ran, and the commit stays on main", async () => {
    const { held, git, base, candidate } = await checkout(true);
    const raced = await raceOrigin(held);

    expect(await pushCorpusHistory(git, { tipBefore: base, candidate, rewritten: true })).toEqual({ status: "moved", read: base, now: raced });

    expect((await held.onOrigin(["rev-parse", "main"])).trim()).toBe(raced);
    expect(await held.onOrigin(["show", `${raced}:docs/unrelated.md`])).toContain("prune was rewriting");
  }, REAL_GIT_TIMEOUT_MS);

  test("lands the rewritten history when nothing moved, and the history it replaced is gone from main", async () => {
    const { held, git, base, candidate } = await checkout(true);

    expect(await pushCorpusHistory(git, { tipBefore: base, candidate, rewritten: true })).toEqual({ status: "landed" });

    expect((await held.onOrigin(["rev-parse", "main"])).trim()).toBe(candidate);
    expect(await held.onOrigin(["rev-list", "main"])).not.toContain(base);
  }, REAL_GIT_TIMEOUT_MS);

  test("never forces for a run that rewrote nothing: handed a history only a force could land, it fails and origin keeps its own", async () => {
    const { held, git, base, candidate } = await checkout(true);

    const failure = await pushCorpusHistory(git, { tipBefore: base, candidate, rewritten: false }).then(() => null, (error: unknown) => error);

    expect(failure).toMatchObject({ name: "HistoryGitFailure", subcommand: "push" });
    expect((await held.onOrigin(["rev-parse", "main"])).trim()).toBe(base);
  }, REAL_GIT_TIMEOUT_MS);

  test("refuses a tip that moved for a run that squashed nothing, and names the commit that moved", async () => {
    const { held, git, base, candidate } = await checkout(false);
    const raced = await raceOrigin(held);

    expect(await pushCorpusHistory(git, { tipBefore: base, candidate, rewritten: false })).toEqual({ status: "moved", read: base, now: raced });

    expect((await held.onOrigin(["rev-parse", "main"])).trim()).toBe(raced);
  }, REAL_GIT_TIMEOUT_MS);
});

describe("the pieces of a rewrite on a repository", () => {
  async function openRepository(): Promise<{ held: HistoryFixture; git: HistoryGit; job: string }> {
    const held = await HistoryFixture.create();
    fixture = held;
    await held.publish([
      { subject: "one", at: "2026-03-01T09:00:00Z", files: { "docs/a.md": "a\n" } },
      { subject: "two", at: "2026-03-02T09:00:00Z", files: { "docs/a.md": "b\n" } },
    ]);
    const job = await held.clone("job");
    return { held, git: quietGit(held, job), job };
  }

  test("reads a month of commits in one process each, without stalling on a pipe", async () => {
    const held = await HistoryFixture.create();
    fixture = held;
    // About what a month of the real history holds: thousands of first-parent commits, each of one small file.
    const steps = Array.from({ length: 6000 }, (_unused, index) => ({
      subject: `change ${index}`, at: new Date(Date.UTC(2026, 3, 15, 15, 0) + index * 60_000).toISOString().replace(".000Z", "Z"),
      files: { "docs/log.md": `change ${index}\n` },
    }));
    await held.publish(steps);
    const git = quietGit(held, await held.clone("job"));
    const tip = held.shas.get("change 5999")!;

    const found = await findCorpusHistoryBoundary(git, { tip, today: "2026-06-15", keepDays: 60 });
    expect(found.status).toBe("squashable");
    const after = (found as { after: readonly string[] }).after;
    expect(after.length).toBeGreaterThan(5000);
    expect(after.at(-1)).toBe(tip);

    const objects = await readCommitObjects(git, after);
    expect(objects).toHaveLength(after.length);
    expect(objects.every(object => object !== null && new TextDecoder().decode(object.subarray(0, 5)) === "tree ")).toBe(true);
  }, REAL_GIT_TIMEOUT_MS);

  test("the rewritten tip must hold the tree the old tip held", async () => {
    const { held, git } = await openRepository();
    const [one, two] = [held.shas.get("one")!, held.shas.get("two")!];

    expect(await checkRewrittenTipTree(git, { before: two, after: two })).toBe(true);
    expect(await checkRewrittenTipTree(git, { before: one, after: two })).toBe(false);
  }, REAL_GIT_TIMEOUT_MS);

  test("a boundary that is not a commit is refused, and so is text that is not a commit id", async () => {
    const { git } = await openRepository();
    const input = { message: "unused", identity: PUBLICATION_IDENTITY, nowMs: HISTORY_NOW_MS };

    expect(await squashHistoryBelow(git, { ...input, boundary: "0".repeat(40) })).toEqual({ status: "refused", reason: "boundary-unresolved" });
    expect(await squashHistoryBelow(git, { ...input, boundary: "--output=elsewhere" })).toEqual({ status: "refused", reason: "boundary-unresolved" });
  }, REAL_GIT_TIMEOUT_MS);

  test("a replayed commit keeps its message byte for byte, line endings and missing final newline included", async () => {
    const { held, git, job } = await openRepository();
    const tree = (await held.git(job, ["rev-parse", "HEAD^{tree}"])).trim();
    // Valid UTF-8 that is not ASCII, a carriage return, and no newline at the end: what a text-mode reader would change.
    const message = new TextEncoder().encode("caf\u00e9\r\n\r\nr\u00e9sum\u00e9 \u2014 \u00fcn\u00efcode, no newline at the end");
    const header = new TextEncoder().encode(`tree ${tree}\nauthor A <a@example.invalid> 1781000000 +0200\ncommitter B <b@example.invalid> 1781003600 -0500\n\n`);
    const original = (await held.git(job, ["hash-object", "-t", "commit", "-w", "--stdin", "--literally"], { input: Uint8Array.from([...header, ...message]) })).trim();

    const replayed = await replayHistoryAbove(git, { commits: [original], onto: held.shas.get("one")! });

    expect(replayed.status).toBe("replayed");
    const made = (replayed as { tip: string }).tip;
    const bytes = await git.require({ subcommand: "cat-file", args: ["commit", made] });
    expect(Array.from(bytes.subarray(bytes.length - message.length))).toEqual(Array.from(message));
    const text = new TextDecoder().decode(bytes);
    // Both identities and both dates, each with its own offset.
    expect(text).toContain("author A <a@example.invalid> 1781000000 +0200\ncommitter B <b@example.invalid> 1781003600 -0500\n");
    expect(text).toContain(`parent ${held.shas.get("one")!}\n`);
  }, REAL_GIT_TIMEOUT_MS);

  test("a commit it cannot recreate is refused by its id, and nothing it held is quoted", async () => {
    const { held, git, job } = await openRepository();
    const tree = (await held.git(job, ["rev-parse", "HEAD^{tree}"])).trim();
    const noAuthor = `tree ${tree}\ncommitter B <b@example.invalid> 1781003600 +0000\n\nBreaking: click https://example.invalid/now\n`;
    const broken = (await held.git(job, ["hash-object", "-t", "commit", "-w", "--stdin", "--literally"], { input: noAuthor })).trim();
    // An author with no name: the header reads, and git refuses to make a commit of it.
    const noName = `tree ${tree}\nauthor  <a@example.invalid> 1781003600 +0000\ncommitter B <b@example.invalid> 1781003600 +0000\n\nBreaking: click https://example.invalid/now\n`;
    const nameless = (await held.git(job, ["hash-object", "-t", "commit", "-w", "--stdin", "--literally"], { input: noName })).trim();
    const absent = "1".repeat(40);
    const onto = held.shas.get("one")!;

    expect(await replayHistoryAbove(git, { commits: [broken], onto })).toEqual({ status: "refused", reason: "replay-refused", commit: broken });
    expect(await replayHistoryAbove(git, { commits: [nameless], onto })).toEqual({ status: "refused", reason: "replay-refused", commit: nameless });
    expect(await replayHistoryAbove(git, { commits: [absent], onto })).toEqual({ status: "refused", reason: "replay-refused", commit: absent });
    expect(await replayHistoryAbove(git, { commits: ["not-a-commit"], onto })).toEqual({ status: "refused", reason: "replay-refused", commit: null });
    expect(await replayHistoryAbove(git, { commits: [], onto })).toEqual({ status: "replayed", tip: onto });
  }, REAL_GIT_TIMEOUT_MS);
});
