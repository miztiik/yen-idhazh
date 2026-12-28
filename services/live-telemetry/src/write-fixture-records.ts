/** Which Live telemetry run records does a test copy of the site hold, filed by the run recorder without delivery? */
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { DateStampSchema } from "@idhazh/common-contracts";
import { LIVE_CONTRACT_VERSION, RecordLiveRunRequestSchema } from "./declare-live-contracts";
import { LIVE_CONFIG_PATH, loadLiveConfig } from "./load-live-config";
import { recordLiveRun } from "./record-live-run";
import { createGitRunner } from "./run-git";

const FixtureArgumentsSchema = z.strictObject({ "state-root": z.string().min(1), date: DateStampSchema });

/** One pushed pass and one that changed nothing, so the run panel has both to draw. */
function fixtureRuns(date: string) {
  const snapshot = {
    branch: "live-telemetry", today: date, max_tail_days: 7, ledger_count: 13, file_count: 26,
    previous_tip: null, commit_sha: null, tree_sha: null, consented_ledger_count: 16, ledgers_packed: 12,
    files_packed: 24, rows_packed: 4_820, bytes_packed: 612_400, set_aside_count: 0, failed_ledger_count: 0,
  };
  return [
    { at: "08:50:15", id: 2001, report: { ...snapshot, status: "pushed", ledgers_changed: 3, duration_ms: 14_200 } },
    { at: "09:50:10", id: 2002, report: { ...snapshot, status: "unchanged", ledgers_changed: 0, duration_ms: 6_100 } },
  ].map(run => ({
    now: new Date(`${date}T${run.at}Z`),
    request: RecordLiveRunRequestSchema.parse({
      version: LIVE_CONTRACT_VERSION, workflow_run_id: run.id, workflow_run_attempt: 1,
      trigger_event: "schedule", publish_outcome: "success", snapshot: run.report,
    }),
  }));
}

/** Config comes from `root`; rows are written under `stateRoot`, which may sit outside it. Returns the count. */
export async function writeFixtureRecords(
  input: Readonly<{ root: string; stateRoot: string; date: string }>,
): Promise<number> {
  const root = resolve(input.root);
  const config = await loadLiveConfig(join(root, LIVE_CONFIG_PATH));
  const target = {
    root, stateRoot: input.stateRoot, deliver: false,
    git: createGitRunner({ root, timeoutMs: config.git_timeout_ms }),
  };
  const runs = fixtureRuns(input.date);
  for (const run of runs) await recordLiveRun(target, run.request, run.now);
  return runs.length;
}

if (import.meta.main) {
  const { values } = parseArgs({ args: Bun.argv.slice(2), options: {
    "state-root": { type: "string" }, date: { type: "string" },
  } });
  const given = FixtureArgumentsSchema.parse(values);
  const records = await writeFixtureRecords({ root: process.cwd(), stateRoot: given["state-root"], date: given.date });
  process.stdout.write(`${JSON.stringify({ records })}\n`);
}
