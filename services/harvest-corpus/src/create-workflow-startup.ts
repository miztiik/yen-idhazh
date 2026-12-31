/** Bind the harvest client to the current planner artifact and the authorized workflow job. */
import { randomUUID } from "node:crypto";
import { AccountingDaySchema, CommitShaSchema, createRootContext, PositiveCountSchema } from "@idhazh/common-contracts";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { z } from "zod";
import { CORPUS_JOB, CorpusStartupSchema } from "./declare-corpus-contracts";

export async function createWorkflowStartup(root: string, selectionPath: string) {
  const env = process.env;
  if (env.GITHUB_REF !== "refs/heads/main" || env.GITHUB_JOB !== CORPUS_JOB
    || env.GITHUB_WORKFLOW_REF !== `${env.GITHUB_REPOSITORY}/.github/workflows/digest.yml@refs/heads/main`) {
    throw new Error("This job cannot publish the corpus");
  }
  const day = AccountingDaySchema.parse(env.ACCOUNTING_DAY);
  const platformRun = z.string().regex(/^[1-9][0-9]*$/).parse(env.GITHUB_RUN_ID);
  const event = z.enum(["schedule", "workflow_dispatch"]).parse(env.GITHUB_EVENT_NAME);
  const run_id = `${day}-${platformRun}`;
  const attempt = PositiveCountSchema.parse(Number(env.GITHUB_RUN_ATTEMPT));
  const git_sha = CommitShaSchema.parse(env.GITHUB_SHA);
  const path = `backend/var/${CORPUS_JOB}/${randomUUID()}`;
  return CorpusStartupSchema.parse({
    group: "corpus", nonce: randomUUID(), server: await loadHonoSettings(root, "corpus"),
    directory: `${path}/host`,
    run: { run_id, attempt, started_at: new Date().toISOString(), context: createRootContext() },
    harvest: {
      run_id, attempt, git_sha, digest_date: day, trigger: event === "schedule" ? "scheduled" : "manual",
      input_root: null, snapshot_root: `${path}/baseline`, scratch_root: `${path}/prepared`,
    },
    publication: { selection_path: selectionPath, dispatch_count: Number(env.DISPATCH_COUNT), lease: randomUUID() },
  });
}
