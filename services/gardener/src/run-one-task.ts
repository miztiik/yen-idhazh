/** How does one task run, timed, with whatever it throws read once for what it means and turned into its pass? */
import { stopFor } from "@idhazh/common-contracts";
import type { GardenerFault, TaskPolicy } from "@idhazh/common-contracts";
import { classifyError, faultOf } from "./classify-task-error";
import type { ShardClock } from "./declare-shard-run";
import type { EmitGardenerEvent } from "./declare-gardener-event-sink";
import type { TaskContext } from "./declare-task-context";
import type { ServedTask } from "./declare-task-function";
import { PruneInterruptedError, createPass } from "./declare-task-pass";
import type { Pass } from "./declare-task-pass";

export type RanTask = Readonly<{
  pass: Pass;
  durationMs: number;
  // What stopped the task, which its event names by type and place and never by text. Null when nothing threw.
  failure: unknown;
}>;

// The pass of a task that stopped before it reached a single member, for this cause: the ceiling it was held to
// and whether it was live are the declaration's, and everything it counted is nothing.
function createUnreachedPass(name: string, policy: TaskPolicy, fault: GardenerFault): Pass {
  return createPass({
    collection: name, since: null, until: null, ceiling: policy.max_deletes_per_run, dry_run: policy.dry_run, seen: 0, selected: 0,
    taken: [], bytes_freed: 0, stopped_because: stopFor(fault), resume_from: null, fault,
  });
}

/**
 * Run one task and time it. A task that stopped part way throws a `PruneInterruptedError` carrying what it had
 * already done, and that pass is the one recorded, with the error that stopped it kept beside it. Any other error
 * is read for what it means: a code defect or a refusal only a person can settle ends the task `failed`, and a
 * cause outside the code, such as GitHub not answering, ends it `deferred`. Either way the task's siblings still
 * run, and nothing here carries what the error said.
 */
export async function runOneTask(
  held: Readonly<{ name: string; policy: TaskPolicy; task: ServedTask }>, context: TaskContext, emit: EmitGardenerEvent, clock: ShardClock,
): Promise<RanTask> {
  const started = clock.elapsed();
  let pass: Pass;
  let failure: unknown = null;
  try {
    pass = await held.task.run(context, emit);
  } catch (caught) {
    if (caught instanceof PruneInterruptedError) {
      pass = caught.so_far;
      failure = caught.cause;
    } else {
      pass = createUnreachedPass(held.name, held.policy, faultOf(classifyError(caught)));
      failure = caught;
    }
  }
  return { pass, durationMs: Math.trunc(clock.elapsed() - started), failure };
}
