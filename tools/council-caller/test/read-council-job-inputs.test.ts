import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { readCouncilJobInputs } from "../src/read-council-job-inputs";

const entry = resolve(import.meta.dir, "../src/read-council-job-inputs.ts");
async function withInputs(run: (root: string, config: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "council-inputs-"));
  try {
    const config = join(root, "config");
    await mkdir(config);
    await run(root, config);
  } finally { await rm(root, { recursive: true }); }
}

test("draw uses the configured shard deadline without looking up a runtime", async () => {
  await withInputs(async (root, config) => {
    const input = { root, env: {}, signal: new AbortController().signal };
    const readBound = () => readCouncilJobInputs({ ...input, command: "shard-bound" });
    const roster = join(config, "llm_council.json");
    await writeFile(roster, '{"shard_timeout_minutes":213}');
    expect(await readBound()).toEqual({ shard_timeout_minutes: 213 });
    for (const invalid of ["0", "213.0", "213e0", '"213"', "true"]) {
      await writeFile(roster, `{"shard_timeout_minutes":${invalid}}`);
      await expect(readBound()).rejects.toThrow("shard_timeout_minutes");
    }
    await writeFile(roster, "{}");
    await expect(readBound()).rejects.toThrow("shard_timeout_minutes");
  });
});

test("an invalid second job bound leaves neither Actions output", async () => {
  await withInputs(async (root, config) => {
    await writeFile(join(config, "llm_council_job_timeouts.json"),
      '{"planning_timeout_minutes":21,"collection_timeout_minutes":27.0}');
    const run = Bun.spawnSync([process.execPath, entry, "bounds"], { cwd: root, env: {} });
    expect(run.exitCode).toBe(1);
    expect(run.stdout.toString()).toBe("");
    expect(run.stderr.toString()).toContain("collection_timeout_minutes");
  });
});
