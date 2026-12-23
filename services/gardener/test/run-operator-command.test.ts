/** Through the real list entry files, does a command answer from a config root, and refuse a bad line or config with exit 2? */
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test } from "bun:test";
import { buildDeclaration, makeConfigRoot, removeConfigRoots, writeGarden } from "./build-gardener-config";

afterAll(removeConfigRoots);

const entry = (file: string): string => fileURLToPath(new URL(`../src/${file}`, import.meta.url));

async function run(file: string, ...words: string[]) {
  const child = Bun.spawn([process.execPath, entry(file), ...words], { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { stdout, stderr, exitCode };
}

async function plant(): Promise<string> {
  const root = await makeConfigRoot();
  await writeGarden(root, 2, { traces: buildDeclaration("retention"), "workflow-artifacts": buildDeclaration("collection", "paused") });
  return root;
}

describe("the list commands", () => {
  test("list the declared tasks of the config they are pointed at", async () => {
    const listed = await run("list-gardener-tasks.ts", "--config", await plant());

    expect(listed).toEqual({
      exitCode: 0, stderr: "",
      stdout: "traces: active retention, keeps 7 days, deletes, owns state/traces\n"
        + "workflow-artifacts: paused collection, keeps 30 days, reports only, owns no folder\n",
    });
  }, 60_000);

  test("say how the wake splits, on one line when --json asks for the plan job's payload", async () => {
    const root = await plant();

    const [shards, payload] = await Promise.all([
      run("list-gardener-shards.ts", "--config", root),
      run("list-gardener-shards.ts", "--config", root, "--json"),
    ]);

    expect(shards.stdout).toBe("1 shards\n  shard 0: traces\nfullest: shard 0, with 1 tasks\n");
    expect(payload.stdout.trimEnd().split("\n")).toHaveLength(1);
    expect(JSON.parse(payload.stdout)).toMatchObject({ any_active_task: true, shard_count: 1, shards: [{ index: 0, task_names: ["traces"] }] });
  }, 60_000);

  test("refuse a word they do not take with their usage line, and a config that cannot be read, with exit 2", async () => {
    const unknown = await run("list-gardener-tasks.ts", "--bogus");

    expect(unknown).toEqual({
      exitCode: 2, stdout: "",
      stderr: "usage: list-gardener-tasks [-h] [--config CONFIG]\nlist-gardener-tasks: error: unrecognized arguments: --bogus\n",
    });

    const missing = await run("list-gardener-shards.ts", "--config", join(await makeConfigRoot(), "absent"));

    expect(missing.exitCode).toBe(2);
    expect(missing.stderr).toStartWith("CONFIG_REFUSED ");
    expect(missing.stdout).toBe("");
  }, 60_000);

  test("say what they take when asked, and exit 0", async () => {
    const help = await run("list-gardener-shards.ts", "-h");

    expect(help.exitCode).toBe(0);
    expect(help.stdout).toStartWith("usage: list-gardener-shards [-h] [--json] [--config CONFIG]\n");
  }, 60_000);
});
