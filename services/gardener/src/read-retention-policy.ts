/** What does a retention declaration say a task needs: its policy narrowed to the kind, the one tree it walks and how far back it looks? */
import type { RetentionPolicy } from "@idhazh/common-contracts";
import { DEFAULT_DAY_LOOKBACK_PERIODS, DEFAULT_MONTH_LOOKBACK_PERIODS } from "./choose-period-inputs";
import type { TaskContext } from "./declare-task-context";
import { TaskInputError } from "./declare-task-errors";

/** The context's declaration as a retention policy, or a refusal: a task is bound to its kind, and this holds it to that. */
export function retentionPolicyOf(context: TaskContext, task: string): RetentionPolicy {
  if (context.policy.kind !== "retention") {
    throw new TaskInputError(`${task} is a retention task and was handed a ${context.policy.kind} declaration`);
  }
  return context.policy;
}

/**
 * The one folder a tree task walks: the folder its declaration owns. The runner's pre-flight holds every folder a
 * declaration owns inside the folders of the ledgers the task is bound to own, so the declaration is the one place
 * the tree is named and no folder is spelled in code.
 */
export function ownedTreeOf(policy: RetentionPolicy, task: string): string {
  const [tree, ...others] = policy.owns;
  if (tree === undefined || others.length > 0) throw new TaskInputError(`${task} walks one tree, so its declaration owns exactly one folder`);
  return tree;
}

/** How many earlier periods a scheduled pass also examines: the declaration's `lookback`, else a week of days or two months. */
export function lookbackPeriodsOf(policy: RetentionPolicy): number {
  if (policy.lookback !== null) return policy.lookback;
  return policy.window.unit === "months" ? DEFAULT_MONTH_LOOKBACK_PERIODS : DEFAULT_DAY_LOOKBACK_PERIODS;
}
