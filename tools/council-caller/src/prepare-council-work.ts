/** Visit every selected preparation and record whether it readied work, declined, or failed. */
import type { CouncilSelection } from "@idhazh/common-contracts";
import { PLANNER_BUNDLE, readPreparation } from "./council-preparation-files";
import type { PreparedUnit } from "./council-preparation-files";
import { verifyCouncilModel } from "./bind-council-model";
import { containTenantFailure } from "./contain-tenant-failure";
import { loadContainedTenants, loadCouncilTenants, requireSelectedWidth } from "./load-council-tenants";
import type { CouncilTenant } from "./load-council-tenants";
import { readCouncilRoster, checkSelectedRoster } from "./read-council-roster";
import { measureCouncilPreparation } from "./record-council-judge-task";
import { recordPreparation } from "./record-council-preparation";
import { errorName, utcStamp } from "./write-council-events";
import type { CouncilEvents } from "./write-council-events";

/** Strict by default; `contain` lets a tenant that cannot load come back failed while the others load. */
export async function loadSelectedTenants(root: string, configRoot: string, selection: CouncilSelection, contain = false) {
  const roster = await readCouncilRoster(configRoot);
  checkSelectedRoster(roster, selection);
  const request = { root, configRoot, roster, names: selection.judges.map(judge => judge.tenant) };
  const { hosts, venuePaths, recordPath, findLedgerOwner }: Awaited<ReturnType<typeof loadContainedTenants>> =
    contain ? await loadContainedTenants(request) : await loadCouncilTenants(request);
  await Promise.all(selection.judges.map(async (judge, index) => {
    requireSelectedWidth(judge, hosts[index]);
    await verifyCouncilModel(configRoot, roster, judge);
  }));
  return { roster, hosts, venuePaths, recordPath, findLedgerOwner };
}

// Cleanup that fails but leaves nothing running costs the tenant its tidy shutdown, not the others their night.
export async function closeCouncilTenant(
  host: CouncilTenant, signal: AbortSignal, emit: CouncilEvents,
): Promise<boolean> {
  if (host.failure !== undefined || host.closePreparation === undefined) return false;
  try {
    await host.closePreparation();
    return false;
  } catch (error) {
    signal.throwIfAborted();
    const failure = containTenantFailure(error);
    await emit({ event: "diagnostic", kind: "exception", judge_id: host.name, error: failure }, "error");
    return true;
  }
}

export async function prepareCouncilWork(input: {
  root: string; configRoot: string; selection: CouncilSelection; env: NodeJS.ProcessEnv; date?: string;
  signal: AbortSignal; emit: CouncilEvents; started: () => void;
}): Promise<0 | 1> {
  const { root, configRoot, selection, env, date, signal, emit } = input;
  const { hosts } = await loadSelectedTenants(root, configRoot, selection, true);
  if (date !== undefined && !selection.judges.some(judge => judge.dates.includes(date))) {
    throw new Error("Council preparation date is not selected");
  }
  const { run_id, attempt, git_sha } = selection;
  let code: 0 | 1 = 0;
  for (const [index, host] of hosts.entries()) {
    const judge = selection.judges[index]!;
    const trial = judge.status === "paused";
    const encoderReady = env.IDHAZH_COUNCIL_ENCODER_READY === "true";
    try {
      for (const day of judge.dates) {
        if (date !== undefined && day !== date) continue;
        signal.throwIfAborted();
        const cell = { run_id, attempt, git_sha, date: day, judge_id: judge.tenant, shard: 0, shards: judge.shards };
        // A failure already filed while choosing dates stands; the tenant is not asked again.
        if ((await readPreparation(root, PLANNER_BUNDLE, cell, trial))?.receipt.state === "failed") {
          code = 1;
          continue;
        }
        const started_at = utcStamp();
        const now = performance.now();
        input.started();
        let unit: PreparedUnit = { ready: false, files: [] };
        let failure = host.failure;
        if (judge.model !== null && (!("model_observation" in judge.model) || judge.model.model_observation === null)) {
          failure ??= "ModelObservationUnavailable";
        }
        if (failure === undefined && host.failure === undefined) {
          try {
            unit = await measureCouncilPreparation({ root, env, cell, trial, signal,
              execute: () => host.prepare({ cell, trial, signal, encoderReady, anchor_date: selection.anchor_date }) });
          } catch (error) {
            signal.throwIfAborted();
            failure = errorName(error);
          }
        }
        if (failure !== undefined) code = 1;
        await recordPreparation({
          root, emit, cell, trial, unit, signal, started_at, seconds_spent: (performance.now() - now) / 1_000,
          ...(failure === undefined ? {} : { failure }),
        });
      }
    } finally {
      if (await closeCouncilTenant(host, signal, emit)) code = 1;
    }
  }
  return code;
}
