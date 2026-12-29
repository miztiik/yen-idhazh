/** Through the real entry file, does an operator's run do its tasks in a planted checkout, file one record, push nothing, and exit as the refusal or the tasks say? */
import { existsSync } from "node:fs";
import { readFile, rmdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test } from "bun:test";
import { buildDeclaration, writeGarden } from "./build-gardener-config";
import type { Declaration } from "./build-gardener-config";
import { dayFile, pauseGardenerFamily, plantGarden, readShardRecord } from "./build-shard-garden";
import { removeCheckouts } from "./make-checkout";

afterAll(removeCheckouts);

const CLI = fileURLToPath(new URL("../src/run-gardener-task.ts", import.meta.url));
// Nothing the runner set for this test run may steer the command: no token, repository or step summary.
const STEERING = /^(?:GITHUB_|GH_|IDHAZH_|RUN_ID$|BUN_OPTIONS$)/;
const ENV = Object.fromEntries(Object.entries(process.env).filter(([name]) => !STEERING.test(name)));

// The command reads the real clock, so the planted days are counted back from today.
const daysAgo = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
const trace = (days: number): string => dayFile("state/traces", daysAgo(days)).replace(/\.txt$/, ".jsonl");

const RUN_ID = "2026-09-27-18012345678";
const REVISION = "a".repeat(40);
const FINGERPRINT_DAY = "state/raw/host-fingerprint/2026/09/27";
const TRACES = buildDeclaration("retention", "active", { window: { unit: "days", value: 7 }, lookback: 90, owns: ["state/traces"] });

/** A checkout holding these declarations and files, whose app config asks for a reading taken without the network. */
async function plant(tasks: Record<string, Declaration>, files: Readonly<Record<string, string>> = {}): Promise<string> {
  const root = await plantGarden(files);
  await writeGarden(join(root, "config"), 1, tasks);
  const appConfig = join(root, "config", "idhazh.json");
  const settings = JSON.parse(await readFile(appConfig, "utf8"));
  Object.assign(settings.observability, {
    host_fingerprint: true, host_fingerprint_placement_enabled: false, host_fingerprint_bandwidth_jobs: [],
  });
  await writeFile(appConfig, JSON.stringify(settings));
  return root;
}

async function launch(root: string, words: readonly string[]) {
  const child = Bun.spawn([process.execPath, CLI, ...words], { cwd: root, stdout: "pipe", stderr: "pipe", env: ENV });
  const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { stdout, stderr, exitCode };
}

// The words come last, so a word given here replaces the one named before it, as argparse has it.
const run = (root: string, ...words: string[]) => launch(root, [
  "--repo-root", root, "--config", join(root, "config"), "--run-id", RUN_ID, "--attempt", "1", "--git-sha", REVISION, ...words,
]);

const recordOf = (stdout: string): string => /^shard 0: wrote (\S+) and pushed nothing$/m.exec(stdout)?.[1] ?? "no record was printed";
const onDisk = (root: string, path: string): boolean => existsSync(join(root, ...path.split("/")));

describe("an operator's run", () => {
  test("takes the old files of its task, keeps the rest, files one record and a hardware row, and exits 0", async () => {
    const root = await plant({ traces: TRACES }, { [trace(20)]: "{}\n", [trace(1)]: "{}\n" });

    const done = await run(root, "traces");

    expect(done.exitCode).toBe(0);
    expect([onDisk(root, trace(20)), onDisk(root, trace(1))]).toEqual([false, true]);
    const rows = await readShardRecord(root, recordOf(done.stdout));
    expect(rows.map(held => [held.row.task, held.row.deleted, held.row.shard])).toEqual([["traces", 1, 0]]);
    // A folder that still holds a reading refuses to be removed, so the reading was filed.
    await expect(rmdir(join(root, FINGERPRINT_DAY))).rejects.toMatchObject({ code: "ENOTEMPTY" });
  }, 180_000);

  test("given a range takes only the days it names, and a shard by number runs the tasks of that shard", async () => {
    const root = await plant({ traces: TRACES }, { [trace(30)]: "{}\n", [trace(20)]: "{}\n" });

    const ranged = await run(root, "traces", "--from", daysAgo(30), "--to", daysAgo(30));

    expect(ranged.exitCode).toBe(0);
    expect([onDisk(root, trace(30)), onDisk(root, trace(20))]).toEqual([false, true]);

    const byShard = await run(root, "--shard", "0");

    expect(byShard.exitCode).toBe(0);
    expect(onDisk(root, trace(20))).toBe(false);
  }, 240_000);

  test("whose task fails still files its record, and exits 1", async () => {
    // With no repository named in the environment a collection fails before it asks GitHub anything.
    const root = await plant({ "workflow-artifacts": buildDeclaration("collection", "active", { collection: "workflow-artifacts" }) });

    const failed = await run(root, "workflow-artifacts");

    expect(failed.exitCode).toBe(1);
    const rows = await readShardRecord(root, recordOf(failed.stdout));
    expect(rows.map(held => [held.row.task, held.row.stopped_because])).toEqual([["workflow-artifacts", "failed"]]);
  }, 180_000);

  test.each([
    ["squash-main-history", buildDeclaration("history"), "squash-main-history rewrites history, and a history task runs only in its own job"],
    ["old-days", buildDeclaration("retention"), "no task in this build serves config/gardener/old-days.json as it is declared. Nothing ran"],
  ])("refuses %s before it writes anything, and exits 2", async (name, declaration, reason) => {
    const root = await plant({ [name]: declaration });

    const refused = await run(root, name);

    expect(refused.exitCode).toBe(2);
    expect(refused.stdout).toStartWith(`shard 0: ${reason}`);
    expect(existsSync(join(root, "state"))).toBe(false);
  }, 180_000);

  test("whose line does not say which run, attempt and commit it is, is refused with exit 2 before it runs", async () => {
    const root = await plant({ traces: TRACES });
    const refusal = async (done: ReturnType<typeof launch>) => {
      const { exitCode, stderr } = await done;
      return [exitCode, stderr.trimEnd().split("\n").at(-1)!.replace("run-gardener-task: error: ", "")];
    };

    expect(await Promise.all([
      refusal(launch(root, ["traces", "--config", join(root, "config")])),
      refusal(run(root, "traces", "--git-sha", "abc")),
      refusal(run(root, "traces", "--run-id", "today")),
      refusal(run(root, "traces", "--attempt", "0")),
    ])).toEqual([
      [2, "the following arguments are required: --run-id, --attempt, --git-sha"],
      [2, "--git-sha takes the forty hex digits of a commit, not 'abc'"],
      [2, "--run-id takes YYYY-MM-DD-N, not 'today'"],
      [2, "--attempt counts from 1, not 0"],
    ]);
    expect(existsSync(join(root, "state"))).toBe(false);
  }, 180_000);

  test("whose record is refused takes back the hardware row it filed, and exits 2", async () => {
    const root = await plant({ traces: TRACES });
    await pauseGardenerFamily(root);

    const refused = await run(root, "traces");

    expect(refused.exitCode).toBe(2);
    expect(refused.stdout).toStartWith("shard 0: the shard's rows were not filed as one record.");
    // The folder was made for the reading and is empty, so this removal succeeds only if the reading was taken back.
    await rmdir(join(root, FINGERPRINT_DAY));
  }, 180_000);
});
