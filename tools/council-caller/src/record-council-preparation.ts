/** File one judge's preparation outcome for one UTC day: its receipt, council record and unit event. */
import { COUNCIL_RUN_RECORD_VERSION } from "@idhazh/common-contracts";
import type { CouncilCell, CouncilSelection } from "@idhazh/common-contracts";
import { encodeCouncilRecord, exportPreparation, preparationOutcome } from "./council-preparation-files";
import type { PreparedUnit } from "./council-preparation-files";
import type { CouncilEvents } from "./write-council-events";

export type TenantFailure = { tenant: string; error: string; started_at: string; seconds_spent: number };

export async function recordPreparation(input: {
  root: string; emit: CouncilEvents; cell: CouncilCell; trial: boolean; unit: PreparedUnit; failure?: string;
  started_at: string; seconds_spent: number; signal: AbortSignal;
}) {
  const { root, emit, cell, trial, unit, failure, signal, started_at, seconds_spent } = input;
  const state = failure !== undefined ? "failed" : unit.ready ? "ready" : "no_work";
  const fields = {
    date: cell.date, run_id: cell.run_id, judge_id: cell.judge_id, evaluation_step: "select_judge_work",
    work_part_index: null, work_part_count: state === "ready" ? cell.shards : 0, outcome: preparationOutcome[state],
  };
  const record = encodeCouncilRecord({
    version: COUNCIL_RUN_RECORD_VERSION, ...fields, fault: failure === undefined ? null : "raised",
    started_at, seconds_spent, model_calls: null, tokens_in: null, tokens_out: null, model_seconds: null,
  });
  await exportPreparation({ root, cell, trial, unit, record, signal, ...(failure === undefined ? {} : { error: failure }) });
  await emit({ event: "unit-finished", ...fields, ...(failure === undefined ? {} : { error: failure }) },
    failure === undefined ? "info" : "error");
}

/** A tenant that could not choose dates is filed failed for the anchor date, the one date it was offered. */
export async function recordSelectionFailures(input: {
  root: string; emit: CouncilEvents; selection: CouncilSelection; failures: readonly TenantFailure[]; signal: AbortSignal;
}) {
  const { root, emit, selection, failures, signal } = input;
  const { run_id, attempt, git_sha, anchor_date } = selection;
  for (const { tenant, error, started_at, seconds_spent } of failures) {
    const judge = selection.judges.find(item => item.tenant === tenant);
    if (judge === undefined) throw new Error("A failed Council tenant is not part of its selection");
    await recordPreparation({
      root, emit, signal, trial: judge.status === "paused", unit: { ready: false, files: [] }, failure: error,
      started_at, seconds_spent,
      cell: { run_id, attempt, git_sha, date: anchor_date, judge_id: tenant, shard: 0, shards: judge.shards },
    });
  }
}
