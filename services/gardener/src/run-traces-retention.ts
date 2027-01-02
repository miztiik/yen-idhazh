/** Which committed span traces are too old for anybody to open? */
import type { EmitGardenerEvent } from "./declare-gardener-event-sink";
import type { TaskContext } from "./declare-task-context";
import type { NamedTask } from "./declare-task-function";
import type { Pass } from "./declare-task-pass";
import { addUtcDays } from "./name-utc-periods";
import { filesNamed, measureKeptDays } from "./read-named-trees";
import { ownedTreeOf, retentionPolicyOf } from "./read-retention-policy";
import { traceDayOf } from "./read-trace-day";
import { firstKeptDay, ownedTree, takeFiles } from "./take-retention-files";
import type { Aged } from "./take-retention-files";

// A trace is the file an operator opens to walk one recent run step by step, and the lasting record of a run is the
// span rollup beside it, so a trace past its window is deleted whole rather than folded - a fold would invent a total
// nobody reads. A trace is kept while it is less than the window's days old, so the last that-many days survive. A
// trace dated after the wake stays, and a file whose path names no day is left alone.
//
// A day folder left empty is not dropped here: git records no empty folder.

// A trace is JSON lines, one file a writer inside a day folder, named for that writer rather than minted by the
// ledger door. The suffix is the writer's format, so it is a protocol constant and not a knob.
const TRACE_SUFFIX = ".jsonl";

/** Take every trace at least the window's days old, in path order. */
export async function runTracesRetention(context: TaskContext, emit: EmitGardenerEvent): Promise<Pass> {
  const policy = retentionPolicyOf(context, TRACES_TASK.name);
  // The last `days` days survive: today and the `days - 1` before it.
  const firstKept = firstKeptDay(policy.window, context.today, days => addUtcDays(context.today, -(days - 1)));
  const collection = ownedTreeOf(policy, TRACES_TASK.name);
  const tree = ownedTree(context, collection);
  const aged: Aged[] = [];
  if (tree !== null && firstKept !== null) {
    for (const path of filesNamed(context.listing, tree, TRACE_SUFFIX)) {
      const day = traceDayOf(path, tree);
      if (day !== null && day < firstKept) aged.push({ path, day });
    }
  }
  const stored_bytes = await measureKeptDays(context.listing, tree, firstKept, context.today);
  return { ...await takeFiles(context, aged, { collection, firstKept, emit }), stored_bytes };
}

export const TRACES_TASK = { name: "traces", kind: "retention", ownedLedgers: ["traces"], run: runTracesRetention } as const satisfies NamedTask;
