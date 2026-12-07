/** Visit every selected preparation and record whether it readied work, declined, or failed. */
import { COUNCIL_FILE_VERSION } from "@idhazh/common-contracts";
import type { CouncilSelection } from "@idhazh/common-contracts";
import { encodeCouncilRecord, exportPreparation, preparationOutcome } from "./council-preparation-files";
import type { PreparedUnit } from "./council-preparation-files";
import { verifyCouncilModel } from "./bind-council-model";
import { loadCouncilTenants, requireSelectedWidth } from "./load-council-tenants";
import { readCouncilRoster, checkSelectedRoster } from "./read-council-roster";
import { measureCouncilPreparation } from "./record-council-judge-task";
import { errorName, utcStamp } from "./write-council-events";
import type { CouncilEvents } from "./write-council-events";

export async function loadSelectedTenants(root: string, configRoot: string, selection: CouncilSelection) {
  const roster = await readCouncilRoster(configRoot);
  checkSelectedRoster(roster, selection);
  const { hosts, venuePaths, recordPath } = await loadCouncilTenants({
    root, configRoot, roster, names: selection.judges.map(judge => judge.tenant),
  });
  await Promise.all(selection.judges.map(async (judge, index) => {
    requireSelectedWidth(judge, hosts[index]);
    await verifyCouncilModel(root, configRoot, roster, judge);
  }));
  return { roster, hosts, venuePaths, recordPath };
}

export async function prepareCouncilWork(input: {
  root: string; configRoot: string; selection: CouncilSelection; env: NodeJS.ProcessEnv; date?: string;
  signal: AbortSignal; emit: CouncilEvents; started: () => void;
}): Promise<0 | 1> {
  const { root, configRoot, selection, env, date, signal, emit } = input;
  const { hosts } = await loadSelectedTenants(root, configRoot, selection);
  if (date !== undefined && !selection.judges.some(judge => judge.dates.includes(date))) {
    throw new Error("Council preparation date is not selected");
  }
  const { run_id, attempt, git_sha } = selection;
  let code: 0 | 1 = 0;
  for (const [index, host] of hosts.entries()) {
    const judge = selection.judges[index]!;
    const trial = judge.status === "paused";
    const encoderAssets = env.IDHAZH_COUNCIL_ENCODER_ASSETS;
    try {
      for (const day of judge.dates) {
        if (date !== undefined && day !== date) continue;
        signal.throwIfAborted();
        const cell = { run_id, attempt, git_sha, date: day, judge_id: judge.tenant, shard: 0, shards: judge.shards };
        const started_at = utcStamp();
        const now = performance.now();
        input.started();
        let unit: PreparedUnit;
        let failure: string | undefined;
        try {
          unit = await measureCouncilPreparation({ root, env, cell, trial, signal,
            execute: () => host.prepare({ cell, trial, signal, ...(encoderAssets === undefined ? {} : { encoderAssets }) }) });
        } catch (error) {
          signal.throwIfAborted();
          failure = errorName(error);
          unit = { ready: false, files: [] };
          code = 1;
        }
        const state = failure !== undefined ? "failed" : unit.ready ? "ready" : "no_work";
        const fields = {
          date: day, run_id, judge_id: judge.tenant, evaluation_step: "select_judge_work",
          work_part_index: null, work_part_count: state === "ready" ? judge.shards : 0,
          outcome: preparationOutcome[state],
        };
        const record = encodeCouncilRecord({
          version: COUNCIL_FILE_VERSION, ...fields, fault: failure === undefined ? null : "raised",
          started_at, seconds_spent: (performance.now() - now) / 1_000,
          model_calls: null, tokens_in: null, tokens_out: null, model_seconds: null,
        });
        await exportPreparation({ root, cell, trial, unit, record, signal, ...(failure === undefined ? {} : { error: failure }) });
        await emit({ event: "unit-finished", ...fields, ...(failure === undefined ? {} : { error: failure }) },
          failure === undefined ? "info" : "error");
      }
    } finally { await host.closePreparation?.(); }
  }
  return code;
}
