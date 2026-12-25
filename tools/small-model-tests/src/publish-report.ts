/** How does the report job commit this run's numbered report, and the newest copy, to main? */
import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createRootContext } from "@idhazh/common-contracts";
import { deliverDataOverHttp } from "@idhazh/data-delivery-api/client";
import { REPORT_DIR, reportPath } from "./name-report";
import { gitOutput } from "./run-git";

// The newest report also stays at the folder's address.
export const LATEST_PATH = `${REPORT_DIR}/index.html`;

/** The numbered page must be new; the newest copy replaces the blob named on the base it publishes to. */
export async function publishReport(root: string, page: string, reportId: string, env: NodeJS.ProcessEnv) {
  if (env.GITHUB_REF !== "refs/heads/main") throw new Error("Only a run on main may publish the report.");
  const { GITHUB_RUN_ID: runId, GITHUB_RUN_ATTEMPT: attempt = "1" } = env;
  if (!runId) throw new Error("Publishing needs a workflow run.");
  const bytes = await readFile(page);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const scratch = join(root, "backend", "var", "small-model-tests");
  const sourceRoot = join(scratch, "publish");
  const paths = [reportPath(reportId), LATEST_PATH];
  await mkdir(dirname(join(sourceRoot, LATEST_PATH)), { recursive: true });
  await mkdir(join(scratch, "delivery"), { recursive: true });
  for (const path of paths) await writeFile(join(sourceRoot, path), bytes);
  await gitOutput(root, ["fetch", "--no-tags", "origin", "main"]);
  const base = await gitOutput(root, ["rev-parse", "FETCH_HEAD"]);
  // A null baseline means the path must not exist, so a numbered page is never overwritten.
  const latest = /^100644 blob ([a-f0-9]+)\t/u.exec(await gitOutput(root, ["ls-tree", base, "--", LATEST_PATH]));
  const baselines = [null, latest ? { mode: "100644" as const, oid: latest[1]! } : null];
  const files = paths.map(path => ({ source_path: path, target_path: path }));
  const result = await deliverDataOverHttp({
    root, directory: join(scratch, "delivery"), sourceRoot,
    permittedPaths: [REPORT_DIR], files,
    verifiedBatch: {
      base_commit: base,
      files: files.map((file, index) => ({ ...file, sha256, replacement_baseline: baselines[index] })),
    },
    run: { run_id: runId, attempt: Number(attempt), started_at: new Date().toISOString(), context: createRootContext() },
    message: `small-model-tests: report ${reportId} for run ${runId}`,
  });
  const line = `Report ${reportId} on main: ${result.status} ${result.commit ?? ""}, `
    + `served at lab/small-model-tests/${reportId}.html\n`;
  if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY, `\n${line}`);
  process.stdout.write(line);
}

if (import.meta.main) {
  const { values } = parseArgs({
    args: Bun.argv.slice(2), strict: true, allowPositionals: false,
    options: { page: { type: "string" }, "report-id": { type: "string" } },
  });
  if (!values.page || !values["report-id"]) throw new Error("Usage: --page <report html> --report-id <id>");
  await publishReport(process.cwd(), resolve(values.page), values["report-id"], process.env);
}
