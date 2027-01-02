/** Which per-run blocks of a published day can no run of that day need any more? */
import { lookbackPeriodsOf } from "@idhazh/common-contracts";
import type { EmitGardenerEvent } from "./declare-gardener-event-sink";
import type { TaskContext } from "./declare-task-context";
import type { NamedTask } from "./declare-task-function";
import type { Pass } from "./declare-task-pass";
import { chooseBacklogDays } from "./choose-backlog-days";
import { dropEmptyDayFolders } from "./drop-empty-day-folders";
import { addUtcDays } from "./name-utc-periods";
import { datedDays, measureKeptDays } from "./read-named-trees";
import { ownedTreeOf, retentionPolicyOf } from "./read-retention-policy";
import { firstKeptDay, ownedTree, takeFiles } from "./take-retention-files";

// A block is one run's half of a published day, and the day is assembled out of every block of its date. While the
// date can still gain a run the blocks are live; after that they are a second full copy of every story. So a day's
// blocks go once it is older than the window, one file at a time with the folders it leaves empty. A run re-run or
// recovered later than that is refused, because the day it would add to no longer has every block. The published
// day is never touched here or anywhere.
//
// The window is counted in whole days back from the wake: today and that many days before it are kept. The Gardener's
// declaration reader refuses a window that would include today, so this never selects a day a concurrent assemble
// is still writing into.

/** Take every block of every day before the first day the window keeps, oldest day first. */
export async function runDigestFragmentsRetention(context: TaskContext, emit: EmitGardenerEvent): Promise<Pass> {
  const policy = retentionPolicyOf(context, DIGEST_FRAGMENTS_TASK.name);
  const firstKept = firstKeptDay(policy.window, context.today, days => addUtcDays(context.today, -days));
  const collection = ownedTreeOf(policy, DIGEST_FRAGMENTS_TASK.name);
  const tree = ownedTree(context, collection);
  const candidateDays = chooseBacklogDays({
    range: context.period_range, firstKept, lookbackPeriods: lookbackPeriodsOf(policy), subject: "digest-fragments backlog range",
  });
  const aged = tree === null
    ? []
    : datedDays(context.listing, tree, candidateDays).flatMap(day => day.files.map(path => ({ path, day: day.published })));
  const stored_bytes = await measureKeptDays(context.listing, tree, firstKept, context.today);
  const pass = await takeFiles(context, aged, {
    collection, firstKept, emit, afterDelete: path => dropEmptyDayFolders(context.repo_root, path),
  });
  return { ...pass, stored_bytes };
}

export const DIGEST_FRAGMENTS_TASK = {
  name: "digest-fragments", kind: "retention", ownedLedgers: ["digest-fragments"], run: runDigestFragmentsRetention,
} as const satisfies NamedTask;
