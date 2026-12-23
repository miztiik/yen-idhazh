/** Which tasks does an operator's line name, and as which shard do they run? */
import type { GardenerPlan } from "@idhazh/common-contracts";
import { OperatorUsageRefusal } from "./declare-operator-command";
import { planGardenerShards } from "./plan-gardener-shards";
import type { GardenerDeclarations } from "./read-gardener-declarations";

/** This wake's shards as a schedule cuts them, which no manual dispatch narrows. */
export function planWholeWake(declarations: GardenerDeclarations): GardenerPlan {
  return planGardenerShards(declarations, { event: "", telemetry_proof: false, force: false }).plan;
}

/** One task by its name, run as shard 0, refused unless it is declared and active; or every task of one shard of this wake. */
export function chooseOperatorTasks(
  named: Readonly<{ name: string }> | Readonly<{ shard: number }>, declarations: GardenerDeclarations,
): Readonly<{ names: readonly string[]; shard: number }> {
  if ("name" in named) {
    const policy = declarations.tasks.get(named.name);
    if (policy === undefined) {
      throw new OperatorUsageRefusal(`no task is called ${named.name}: there is no config/gardener/${named.name}.json`);
    }
    if (policy.lifecycle_status !== "active") {
      throw new OperatorUsageRefusal(`${named.name} is ${policy.lifecycle_status}, and only an active task runs. Set it active in its declaration first`);
    }
    return { names: [named.name], shard: 0 };
  }
  const plan = planWholeWake(declarations);
  const held = plan.shards[named.shard];
  if (held === undefined) {
    throw new OperatorUsageRefusal(`this wake has ${plan.shard_count} shards, numbered from 0, so there is no shard ${named.shard}`);
  }
  return { names: held.task_names, shard: named.shard };
}
