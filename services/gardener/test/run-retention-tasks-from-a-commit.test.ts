/** Does a retention task decide from the commit's names alone, and never take a file the commit does not list? Real git, a real origin and real clones. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PublicationInventoryDefaults } from "@idhazh/common-contracts/schemas/publication-inventory";
import { bindGardenerTask } from "../src/bind-gardener-task";
import type { TaskContext } from "../src/declare-task-context";
import type { FileListing } from "../src/list-task-files";
import { CommitCheckout, readCommitListing } from "../src/read-commit-listing";
import { createGitRunner } from "../src/run-git";
import { COMMITTED_CONFIG, GIT_SHA, RUN_ID, committedPolicy } from "./build-committed-task-run";
import { buildOrigin, fullClone, lazyFetches, makeSandbox, originTrees, partialClone } from "./build-git-sandbox";
import type { GitSandbox } from "./build-git-sandbox";
import { plantFiles, removeCheckouts } from "./make-checkout";
import { recordGardenerEvents } from "./record-gardener-events";

afterAll(removeCheckouts);

const TODAY = "2027-11-15";
const committed = (name: string): string => readFileSync(join(COMMITTED_CONFIG, name), "utf8");
const TRIAL_ROOT = "state/raw/traces/pipeline-tests/production-settings";
const OLD_FRAGMENT = "state/digest-fragments/2026/10/20/2026-10-20-1.json";
const OLD_TRACE = "state/traces/2027/11/07/2027-11-07-1-1-work-00.jsonl";
const OLD_TRIAL = `${TRIAL_ROOT}/2027/08/17/old.jsonl`;
const OLD_PICTURE = "frontend/public/digest/2026/10/20/ai-0003.json";
// As old as the other one, and still named by the publication inventory, so it stays.
const NAMED_PICTURE = "frontend/public/digest/2026/10/20/ai-0004.json";
const INVENTORY = "frontend/public/publication.json";
// Every file holds different bytes, so a file the clone never downloaded cannot be mistaken for one it did.
const FILES: Record<string, string> = {
  "config/ledgers.json": committed("ledgers.json"),
  "config/idhazh.json": committed("idhazh.json"),
  "state/digest-fragments/2027/11/14/2027-11-14-1.json": '{"new":"fragment","kept":true}\n',
  [OLD_FRAGMENT]: '{"old":"fragment"}\n',
  [OLD_TRACE]: '{"old":"trace"}\n',
  [OLD_TRIAL]: '{"old":"trial"}\n',
  [OLD_PICTURE]: "a picture, and some bytes more\n",
  [NAMED_PICTURE]: "a picture still published\n",
  [INVENTORY]: JSON.stringify({
    ...PublicationInventoryDefaults,
    entries: [{ root: "public", path: NAMED_PICTURE.slice("frontend/public/".length), bytes: 26, items: 0 }],
  }),
};
// For each task, the one old file it takes from what the commit holds, and a file as old, inside its own named period,
// that nobody committed and only the checkout holds.
const CASES: readonly (readonly [task: string, committed: string, stray: string])[] = [
  ["traces", OLD_TRACE, "state/traces/2027/11/06/2027-11-06-9-1-work-00.jsonl"],
  ["digest-fragments", OLD_FRAGMENT, "state/digest-fragments/2026/10/19/2026-10-19-9.json"],
  ["trials", OLD_TRIAL, `${TRIAL_ROOT}/2027/08/16/stray.jsonl`],
  ["visual-prune", OLD_PICTURE, "frontend/public/digest/2026/10/19/ai-0009.json"],
];

let sandbox: GitSandbox;
let origin: string;
beforeAll(async () => {
  sandbox = await makeSandbox();
  origin = buildOrigin(sandbox, FILES);
});

// A shard's context over `checkout`, with the listing the shard reads off the commit for the whole of the task's folder.
async function contextOver(checkout: string, name: string, changes: Record<string, unknown>, trace: string): Promise<{ context: TaskContext; listing: FileListing }> {
  const policy = committedPolicy(name, changes);
  const git = new CommitCheckout(createGitRunner(checkout, { env: { ...sandbox.env, GIT_TRACE: trace } }));
  const listing = await readCommitListing({ checkout: git, repoRoot: checkout, folders: policy.owns, periodPaths: policy.owns, trees: originTrees(sandbox, origin).read });
  const context: TaskContext = {
    repo_root: checkout, today: TODAY, policy, run_id: RUN_ID, attempt: 1, job: "run-tasks", shard: 0, git_sha: GIT_SHA,
    owned_folders: [...await git.committedFolders(policy.owns)], listing, first_ledger_year: "2026", operator_range: null, period_range: null,
    time_left_ms: () => null,
  };
  return { context, listing };
}

describe("a task that decides from the commit", () => {
  test("takes what it names from a clone that never downloaded it, sizes it from GitHub's metadata, and starts no download", async () => {
    const shard = partialClone(sandbox, origin, "names-only", "config");
    const trace = `${shard}.trace`;
    const { context } = await contextOver(shard, "digest-fragments", { dry_run: false }, trace);

    const pass = await bindGardenerTask("digest-fragments", "retention").run(context, recordGardenerEvents().emit);

    expect(pass.taken).toEqual([OLD_FRAGMENT]);
    expect(pass.bytes_freed).toBe(Buffer.byteLength(FILES[OLD_FRAGMENT] ?? ""));
    expect(lazyFetches(trace)).toBe(0);
    expect(existsSync(join(shard, "state"))).toBe(false);
  });

  test("keeps a picture the inventory still names, in a sparse clone that fetches both", async () => {
    const shard = partialClone(sandbox, origin, "named-picture", "config");
    const { context } = await contextOver(shard, "visual-prune", { dry_run: false }, `${shard}.trace`);

    const pass = await bindGardenerTask("visual-prune", "retention").run(context, recordGardenerEvents().emit);

    expect(pass.taken).toEqual([OLD_PICTURE]);
    expect([OLD_PICTURE, NAMED_PICTURE, INVENTORY].map(path => existsSync(join(shard, ...path.split("/"))))).toEqual([false, true, true]);
  });

  test.each(CASES)("%s never takes a file the commit does not list, however old and wherever it sits in the checkout", async (name, oldFile, stray) => {
    const checkout = fullClone(sandbox, origin, `uncommitted-stray-${name}`);
    await plantFiles(checkout, { [stray]: "never committed\n" });
    const { context } = await contextOver(checkout, name, { dry_run: false }, `${checkout}.trace`);

    const pass = await bindGardenerTask(name, "retention").run(context, recordGardenerEvents().emit);

    expect(pass.taken).toEqual([oldFile]);
    expect([existsSync(join(checkout, ...oldFile.split("/"))), existsSync(join(checkout, ...stray.split("/")))]).toEqual([false, true]);
  });
});
