/** How does the report job commit the current report page to main? */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, posix, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createRootContext } from "@idhazh/common-contracts";
import { deliverDataOverHttp } from "@idhazh/data-delivery-api/client";

// The site build stages this one file by name (frontend/scripts/stage-publication.mjs).
export const REPORT_PATH = "frontend/public/lab/small-model-tests/index.html";

async function git(root: string, args: string[]): Promise<string> {
  const child = Bun.spawn(["git", ...args], { cwd: root, stdout: "pipe", stderr: "inherit" });
  const [output, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  if (code !== 0) throw new Error(`git ${args[0]} failed`);
  return output.trim();
}

/** Each run replaces the page, so the delivery names the file it replaces on the base it publishes to. */
export async function publishReport(root: string, page: string, env: NodeJS.ProcessEnv) {
  if (env.GITHUB_REF !== "refs/heads/main") throw new Error("Only a run on main may publish the report.");
  const { GITHUB_RUN_ID: runId, GITHUB_RUN_ATTEMPT: attempt = "1" } = env;
  if (!runId) throw new Error("Publishing needs a workflow run.");
  const bytes = await readFile(page);
  const scratch = join(root, "backend", "var", "small-model-tests");
  const sourceRoot = join(scratch, "publish");
  await mkdir(dirname(join(sourceRoot, REPORT_PATH)), { recursive: true });
  await mkdir(join(scratch, "delivery"), { recursive: true });
  await writeFile(join(sourceRoot, REPORT_PATH), bytes);
  await git(root, ["fetch", "--no-tags", "origin", "main"]);
  const base = await git(root, ["rev-parse", "FETCH_HEAD"]);
  const entry = /^100644 blob ([a-f0-9]+)\t/u.exec(await git(root, ["ls-tree", base, "--", REPORT_PATH]));
  const file = { source_path: REPORT_PATH, target_path: REPORT_PATH };
  const result = await deliverDataOverHttp({
    root, directory: join(scratch, "delivery"), sourceRoot,
    permittedPaths: [posix.dirname(REPORT_PATH)], files: [file],
    verifiedBatch: {
      base_commit: base,
      files: [{
        ...file, sha256: createHash("sha256").update(bytes).digest("hex"),
        replacement_baseline: entry ? { mode: "100644", oid: entry[1]! } : null,
      }],
    },
    run: { run_id: runId, attempt: Number(attempt), started_at: new Date().toISOString(), context: createRootContext() },
    message: `small-model-tests: report for run ${runId}`,
  });
  process.stdout.write(`Report on main: ${result.status} ${result.commit ?? ""}\n`);
}

if (import.meta.main) {
  const { values } = parseArgs({
    args: Bun.argv.slice(2), strict: true, allowPositionals: false, options: { page: { type: "string" } },
  });
  if (!values.page) throw new Error("Usage: --page <report html>");
  await publishReport(process.cwd(), resolve(values.page), process.env);
}
