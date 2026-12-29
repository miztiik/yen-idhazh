/** Which runs of the rewrite owner leave origin as it was, and with which last line and exit status? */
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { GIT_DIAGNOSTICS_FILE } from "../src/create-git-diagnostics-sink";
import { SQUASH_DECLARATION_FILE } from "../src/get-main-history-squash-due";
import { writeCommittedFile } from "./build-gardener-config";
import { COMMITTED_CONFIG, removeCheckoutRoots } from "./build-gardener-service";
import { CHECKPOINT, REAL_GIT_TIMEOUT_MS, shellPath } from "./build-history-repository";
import type { HistoryFixture } from "./build-history-repository";
import {
  besideCodeRoot, buildAgedSteps, buildCodeRoot, buildOwnedHistory, daysAgo, EVIDENCE, EVIDENCE_DIRECTORY, readEvidence, runHistoryOwner,
} from "./drive-history-owner";

const OWNER_TIMEOUT_MS = REAL_GIT_TIMEOUT_MS + 120_000;
// Text a committed file holds that no line the owner prints may repeat.
const MARKER = "marker-text-from-the-file";

let fixture: HistoryFixture | undefined;
afterEach(async () => {
  await fixture?.close();
  fixture = undefined;
});
afterAll(removeCheckoutRoots);

async function build(files: Readonly<Record<string, string>> = {}) {
  const owned = await buildOwnedHistory(buildAgedSteps({ files }));
  fixture = owned.fixture;
  return owned;
}

const originTip = async (held: HistoryFixture) => (await held.onOrigin(["rev-parse", "main"])).trim();

describe("a run the history job did not ask for", () => {
  test.each([
    ["from a job other than history", { GITHUB_JOB: "plan" }, null],
    ["for a TODAY three days behind this clock", { TODAY: daysAgo(3).slice(0, 10) }, null],
    ["naming its own code root as its data root", {}, "."],
  ] satisfies [string, Record<string, string>, string | null][])("%s is INPUT before a child starts", async (_name, env, historyRoot) => {
    const { fixture: held, dataRoot, tip } = await build();
    const root = await buildCodeRoot();

    const owner = await runHistoryOwner("rewrite", held, root, historyRoot ?? besideCodeRoot(dataRoot), env);

    expect(owner).toMatchObject({ stdout: "", last: "INPUT", exitCode: 2 });
    expect(await Bun.file(join(root, EVIDENCE)).exists()).toBe(false);
    expect(await originTip(held)).toBe(tip);
  }, OWNER_TIMEOUT_MS);
});

describe("a rewrite that ran and published nothing", () => {
  test("refuses a data root with an uncommitted change with exit 2, and keeps the change", async () => {
    const { fixture: held, dataRoot, tip } = await build();
    await writeFile(join(dataRoot, "docs/the-root.md"), "edited, not committed\n");

    const owner = await runHistoryOwner("rewrite", held, await buildCodeRoot(), besideCodeRoot(dataRoot));

    expect(owner).toMatchObject({ stdout: "history refused reason=dirty-tree pushes=0\n", exitCode: 2 });
    expect(await readFile(join(dataRoot, "docs/the-root.md"), "utf8")).toBe("edited, not committed\n");
    expect(await originTip(held)).toBe(tip);
  }, OWNER_TIMEOUT_MS);

  test("ends a push origin refuses as git-failed with exit 1, git's words in the diagnostics file alone", async () => {
    const { fixture: held, dataRoot, tip } = await build();
    await held.writeHook(held.origin, "pre-receive", `echo "::warning::${MARKER}" >&2\nexit 1`);
    const root = await buildCodeRoot();

    const owner = await runHistoryOwner("rewrite", held, root, besideCodeRoot(dataRoot));

    expect(owner).toMatchObject({ stdout: "history git-failed command=push exit_code=1\n", exitCode: 1 });
    expect(owner.stderr).not.toContain(MARKER);
    const { log_filename } = await readEvidence(root);
    expect(await readFile(join(root, EVIDENCE_DIRECTORY, log_filename), "utf8")).not.toContain(MARKER);
    expect(await readFile(join(root, EVIDENCE_DIRECTORY, GIT_DIAGNOSTICS_FILE), "utf8")).toContain(MARKER);
    expect(await originTip(held)).toBe(tip);
  }, OWNER_TIMEOUT_MS);
});

describe("a committed file it cannot use", () => {
  test.each([
    [SQUASH_DECLARATION_FILE, `{ "${MARKER}`, "not-json"],
    ["config/data-delivery.json", JSON.stringify({ name: "Publisher", email: MARKER }), "invalid_format@email"],
    ["config/corpus-harvester/harvest-corpus.json", JSON.stringify({ dataset_root: `elsewhere/${MARKER}` }), "dataset-root-not-a-corpus-folder"],
    [CHECKPOINT, `never, see ${MARKER}`, "not-json"],
  ] as const)("%s, ends CONFIG_REFUSED with the file and the rule, never its text, and pushes nothing", async (file, text, rule) => {
    const { fixture: held, dataRoot, tip } = await build({ [file]: text });
    const root = await buildCodeRoot();

    const owner = await runHistoryOwner("rewrite", held, root, besideCodeRoot(dataRoot));

    expect(owner).toMatchObject({ stdout: "", last: `CONFIG_REFUSED ${file} ${rule}`, exitCode: 2 });
    expect(owner.stderr).not.toContain(MARKER);
    expect(await originTip(held)).toBe(tip);
  }, OWNER_TIMEOUT_MS);
});

describe("a run that does not finish", () => {
  test("outlives the owner's own clock: CANCELLED, the child closed, and nothing pushed", async () => {
    const { fixture: held, dataRoot, tip } = await build();
    const root = await buildCodeRoot();
    const committed = JSON.parse(await readFile(join(COMMITTED_CONFIG, "gardener-service.json"), "utf8"));
    await writeCommittedFile(join(root, "config"), "gardener-service.json", JSON.stringify({ ...committed, history_rewrite_timeout_ms: 2000 }));
    const received = join(held.root, "received.log");
    await held.writeHook(held.origin, "pre-receive", `cat >> "${shellPath(received)}"`);
    // Holds the record commit past the owner's clock, so a stop that did not reach the child would let it push after.
    await held.writeHook(join(dataRoot, ".git"), "post-commit", "sleep 4");

    const owner = await runHistoryOwner("rewrite", held, root, besideCodeRoot(dataRoot));

    expect(owner).toMatchObject({ stdout: "", last: "CANCELLED", exitCode: 2 });
    expect(await readEvidence(root)).toMatchObject({ shutdown: "stopped", error_code: "CANCELLED" });
    expect(await Bun.file(received).exists()).toBe(false);
    expect(await originTip(held)).toBe(tip);
  }, OWNER_TIMEOUT_MS);

  test("by a fault nothing named ends as a crash line that quotes no text, with exit 1", async () => {
    const { fixture: held, dataRoot, tip } = await build();
    const root = await buildCodeRoot();
    // A file where the run keeps its evidence folder: the owner meets an error that no code of its own names.
    await writeCommittedFile(root, EVIDENCE_DIRECTORY, MARKER);

    const owner = await runHistoryOwner("rewrite", held, root, besideCodeRoot(dataRoot));

    expect(owner.stdout).toBe("");
    expect(owner.last).toMatch(/^GARDENER_TASK_FAILED Error( at [\w./-]+:\d+)?$/);
    expect(owner.stderr).not.toContain(MARKER);
    expect(owner.exitCode).toBe(1);
    expect(await originTip(held)).toBe(tip);
  }, OWNER_TIMEOUT_MS);
});
