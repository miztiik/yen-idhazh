/** Which shard results does one run merge, and what do they read as together? */
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ShardResultSchema, TASKS } from "./declare-test-contracts";
import type { ShardResult, TaskName } from "./declare-test-contracts";
import { renderSpeedTable } from "./render-summary";

export async function readShardResults(directory: string) {
  const results: ShardResult[] = [];
  const missing: TaskName[] = [];
  for (const task of TASKS) {
    const file = Bun.file(join(directory, `shard-${task}.json`));
    if (await file.exists()) results.push(ShardResultSchema.parse(await file.json()));
    else missing.push(task);
  }
  return { results, missing };
}

if (import.meta.main) {
  const { values } = parseArgs({
    args: Bun.argv.slice(2), strict: true, allowPositionals: false,
    options: { in: { type: "string" }, out: { type: "string" } },
  });
  if (!values.in || !values.out) throw new Error("Usage: --in <shard results directory> --out <directory>");
  const { results, missing } = await readShardResults(resolve(values.in));
  await mkdir(resolve(values.out), { recursive: true });
  await writeFile(join(resolve(values.out), "report.json"), JSON.stringify(results, null, 2));
  const summary = `## Small model tests\n\n${renderSpeedTable(results)}`
    + (missing.length ? `\nNo result from: ${missing.join(", ")}.\n` : "");
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary);
  console.log(summary);
  if (results.length === 0) process.exitCode = 1;
}
