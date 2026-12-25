/** Which shard results does one run merge, and what do they read as together? */
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ShardResultSchema, TASKS } from "./declare-test-contracts";
import type { ShardResult, TaskName } from "./declare-test-contracts";
import { loadTestSettings } from "./load-test-run";
import { renderReportPage } from "./render-report-page";
import type { PageLinks } from "./render-report-page";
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

function runLinks(env: NodeJS.ProcessEnv): PageLinks {
  const { GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repository, GITHUB_RUN_ID: runId } = env;
  if (!server || !repository || !runId) return null;
  return {
    run: `${server}/${repository}/actions/runs/${runId}`,
    runForm: `${server}/${repository}/actions/workflows/small-model-tests.yml`,
  };
}

if (import.meta.main) {
  const { values } = parseArgs({
    args: Bun.argv.slice(2), strict: true, allowPositionals: false,
    options: { in: { type: "string" }, out: { type: "string" } },
  });
  if (!values.in || !values.out) throw new Error("Usage: --in <shard results directory> --out <directory>");
  const { results, missing } = await readShardResults(resolve(values.in));
  const out = resolve(values.out);
  await mkdir(out, { recursive: true });
  await writeFile(join(out, "report.json"), JSON.stringify(results, null, 2));
  const summary = `## Small model tests\n\n${renderSpeedTable(results)}`
    + (missing.length ? `\nNo result from: ${missing.join(", ")}.\n` : "");
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary);
  process.stdout.write(`${summary}\n`);
  // With no result at all, the published page keeps the last run that had one.
  if (results.length === 0) process.exitCode = 1;
  else await writeFile(join(out, "index.html"), renderReportPage(results, {
    settings: await loadTestSettings(process.cwd()), missing, links: runLinks(process.env),
  }));
}
