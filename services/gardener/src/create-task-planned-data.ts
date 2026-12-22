/** What does the planned-task event say a task is about to run with? */
import { TaskPlannedDataSchema } from "@idhazh/common-contracts";
import type { GardenerEventData, TaskPolicy } from "@idhazh/common-contracts";

// The keys of a declaration that are not knobs: what it is, the folders it may touch and the ledgers it may file
// into, and its prose. Every other key says how the task behaves, and goes in the event as the declaration says it.
const NOT_KNOBS: ReadonlySet<string> = new Set(["kind", "owns", "reads", "appends_to", "prune_refusal"]);

export type PlannedTaskInput = Readonly<{
  task: string;
  policy: TaskPolicy;
  shard: number;
  run_id: string;
  attempt: number;
  today: string;
  // The range a person named for this run, never the window a scheduled wake builds for a retention task.
  operatorRange: readonly [string, string] | null;
  // The declared folders the commit does not hold yet: nothing has written one, and the task's first write makes it.
  absent: readonly string[];
}>;

/** The data of the event that says what one task is about to run with, validated against the event's own schema. */
export function createTaskPlannedData(input: PlannedTaskInput): GardenerEventData<"TaskPlanned"> {
  return TaskPlannedDataSchema.parse({
    severity: "info",
    task: input.task,
    kind: input.policy.kind,
    shard: input.shard,
    run_id: input.run_id,
    attempt: input.attempt,
    today: input.today,
    operator_range: input.operatorRange === null ? null : [...input.operatorRange],
    declared: Object.fromEntries(Object.entries(input.policy).filter(([key]) => !NOT_KNOBS.has(key))),
    absent: [...input.absent],
  });
}
