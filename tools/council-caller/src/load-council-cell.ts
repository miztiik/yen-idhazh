/** Admit a cell only if its judge, width, lifecycle and preset still match the selection. */
import { join } from "node:path";
import { CouncilCellSchema } from "@idhazh/common-contracts";
import { verifyCouncilModel } from "./bind-council-model";
import { councilInvocation, Decimal, readCouncilSelection } from "./council-invocation";
import { loadCouncilTenants, requireSelectedWidth } from "./load-council-tenants";
import { checkSelectedRoster, readCouncilRoster } from "./read-council-roster";

export { readCouncilJson, readCouncilSelection } from "./council-invocation";

export function readCouncilCell(env: NodeJS.ProcessEnv) {
  return CouncilCellSchema.parse({
    ...councilInvocation(env),
    judge_id: env.COUNCIL_TENANT,
    date: env.COUNCIL_DATE,
    shard: Decimal.parse(env.COUNCIL_SHARD),
    shards: Decimal.parse(env.COUNCIL_SHARDS),
  });
}

export async function loadCouncilCell(root: string, env: NodeJS.ProcessEnv) {
  const cell = readCouncilCell(env);
  const selection = readCouncilSelection(env, cell);
  const configRoot = join(root, "config");
  const roster = await readCouncilRoster(configRoot);
  checkSelectedRoster(roster, selection);
  const judge = selection.judges.find(judge => judge.tenant === cell.judge_id && judge.dates.includes(cell.date));
  if (!judge || judge.shards !== cell.shards || cell.shard >= cell.shards
    || (env.COUNCIL_RUNS_MODEL !== undefined && env.COUNCIL_RUNS_MODEL !== String(judge.model !== null))) {
    throw new Error("Council cell does not match selected work");
  }
  if (judge.model !== null && (!("model_observation" in judge.model) || judge.model.model_observation === null)) {
    throw new Error("A model-running Council cell requires its draw's observed model");
  }
  const { hosts } = await loadCouncilTenants({ root, configRoot, roster, names: [judge.tenant] });
  requireSelectedWidth(judge, hosts[0]);
  const model = await verifyCouncilModel(configRoot, roster, judge);
  const observation = model?.observation ?? null;
  if (model !== null && observation === null) {
    throw new Error("A model-running Council cell requires its draw's observed model");
  }
  return {
    cell, judge, selection, model: model === null || observation === null ? null : { ...model, observation }, worker: hosts[0]!.worker,
    budgetMs: roster.shardSeconds * 1_000, preambleMs: roster.shard_preamble_minutes * 60_000,
  };
}
