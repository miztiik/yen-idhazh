/** Which Pages run records does a test copy of the site hold, filed through the publication API without delivery? */
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { CommitShaSchema, DateStampSchema } from "@idhazh/common-contracts";
import { createGitRunner } from "./compare-published-code";
import { createGhRunner } from "./create-gh-evidence-source";
import { createPagesApp } from "./create-pages-app";
import { RECORD_PUBLICATION_PATH } from "./declare-api-paths";
import { RECORD_CONTRACT_VERSION, RecordPublicationResultSchema } from "./declare-publication-contracts";
import type { RecordPublicationRequest } from "./declare-publication-contracts";
import { loadPagesConfig, PAGES_CONFIG_PATH } from "./load-pages-config";

const FixtureArgumentsSchema = z.strictObject({
  "state-root": z.string().min(1), date: DateStampSchema, "target-sha": CommitShaSchema,
});

/** One deployed run and one the gate skipped, so the Pages panel has both to draw. */
function fixtureRequests(date: string, targetSha: string): readonly RecordPublicationRequest[] {
  const run = {
    version: RECORD_CONTRACT_VERSION, workflow_run_attempt: 1, trigger_event: "schedule",
    target_sha: targetSha, decide_result: "success",
  } as const;
  return [
    {
      ...run, workflow_run_id: 1001, recorded_at_utc: `${date}T08:32:00Z`, publish_decided: true,
      reason_code: "same_as_deployed", build_result: "success", deploy_result: "success",
      site_bytes: 4_210_000, site_files: 184,
    },
    {
      ...run, workflow_run_id: 1002, recorded_at_utc: `${date}T09:02:00Z`, publish_decided: false,
      reason_code: "ci_blocked", build_result: "skipped", deploy_result: "skipped", site_bytes: null, site_files: null,
    },
  ];
}

/** Config comes from `root`; rows are written under `stateRoot`, which may sit outside it. Returns the count. */
export async function writeFixtureRecords(
  input: Readonly<{ root: string; stateRoot: string; date: string; targetSha: string }>,
): Promise<number> {
  const root = resolve(input.root);
  const config = await loadPagesConfig(join(root, PAGES_CONFIG_PATH));
  const app = createPagesApp({
    config,
    gh: createGhRunner({ timeoutMs: config.github_timeout_ms }),
    git: createGitRunner({ root, timeoutMs: config.git_timeout_ms }),
    record: { root, stateRoot: input.stateRoot, deliver: false },
  });
  const requests = fixtureRequests(input.date, input.targetSha);
  for (const body of requests) {
    // The route runs in-process: a listener's fixed port would collide across parallel test runs.
    const response = await app.fetch(new Request(new URL(RECORD_PUBLICATION_PATH, "http://127.0.0.1"), {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }));
    const reply: unknown = await response.json();
    if (response.status !== 200) throw new Error(`a fixture run record was refused: ${JSON.stringify(reply)}`);
    RecordPublicationResultSchema.parse(reply);
  }
  return requests.length;
}

if (import.meta.main) {
  const { values } = parseArgs({ args: Bun.argv.slice(2), options: {
    "state-root": { type: "string" }, date: { type: "string" }, "target-sha": { type: "string" },
  } });
  const given = FixtureArgumentsSchema.parse(values);
  const records = await writeFixtureRecords({
    root: process.cwd(), stateRoot: given["state-root"], date: given.date, targetSha: given["target-sha"],
  });
  process.stdout.write(`${JSON.stringify({ records })}\n`);
}
