/** Which rendered pictures are past the archive's window and no longer published, and what did the cleanup find? */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DAYS_PER_PICTURE_MONTH, lookbackPeriodsOf, VisualPruneRowSchema } from "@idhazh/common-contracts";
import type { TaskWindow } from "@idhazh/common-contracts";
import type { EmitGardenerEvent } from "./declare-gardener-event-sink";
import type { TaskContext } from "./declare-task-context";
import type { NamedTask } from "./declare-task-function";
import { TaskInputError } from "./declare-task-errors";
import type { Pass } from "./declare-task-pass";
import { chooseBacklogDays } from "./choose-backlog-days";
import { fileVisualPruneReport, readVisualPruneDoor } from "./file-visual-prune-report";
import { interruptPassAfter } from "./interrupt-pass-after-failure";
import { addUtcDays } from "./name-utc-periods";
import { measureDays, oldestVisual, visualsOlderThan } from "./read-named-trees";
import { readPublishedPaths } from "./read-published-paths";
import { retentionPolicyOf } from "./read-retention-policy";
import { firstKeptDay, ownedTree, takeFiles } from "./take-retention-files";

// A picture is a file named for an item under a published day of the one digest tree this declaration owns, and the
// day's own payloads are never candidates - they are the record that the day happened. A day before the first one
// the window keeps may lose its pictures once the publication inventory no longer names them, so a named file is never
// absent; the publisher drops them as it records later days. Oldest day goes first, up to the declaration's ceiling:
// the fuse, because a date read wrong must never eat the archive. The window is whole days back from the wake.
//
// Every pass that walks the tree files one report row, whatever it found, through the ledger door into
// `visual-prunes` - the ledger this declaration `appends_to`. A series written only on the interesting runs could
// not show a backlog shrinking, because the runs it skipped would have been the baseline. The row carries what the
// fuse held back, which the take cannot count past its ceiling, so this counts it. A tree the commit does not hold
// is not walked, so it is not reported either: the runner has already said why it walks none.

// The report's own word for a window that keeps every day: a policy that is switched off.
const SWITCHED_OFF_POLICY_MONTHS = -1;

function policyMonthsOf(window: TaskWindow): number {
  switch (window.unit) {
    case "forever": return SWITCHED_OFF_POLICY_MONTHS;
    case "days": return Math.floor(window.value / DAYS_PER_PICTURE_MONTH);
    case "months": return window.value;
  }
}

// The day a picture is filed under, read from the three folders above it.
const dayOfPicture = (path: string): string => path.split("/").slice(-4, -1).join("-");

/** Take the oldest pictures past the window up to the fuse, and file what was found. */
export async function runVisualPrune(context: TaskContext, emit: EmitGardenerEvent): Promise<Pass> {
  const policy = retentionPolicyOf(context, VISUAL_PRUNE_TASK.name);
  const [collection] = policy.owns;
  const fuse = policy.max_deletes_per_run;
  if (collection === undefined || policy.owns.length !== 1 || fuse === null) {
    throw new TaskInputError(
      "visual-prune walks one digest tree and reports the fuse that held a pass back, so config/gardener/visual-prune.json owns "
      + "exactly one folder and names a max_deletes_per_run",
    );
  }
  const firstKept = firstKeptDay(policy.window, context.today, days => addUtcDays(context.today, -days));
  const root = ownedTree(context, collection);
  if (root === null) return takeFiles(context, [], { collection, firstKept, emit });
  const candidateDays = chooseBacklogDays({
    range: context.period_range, firstKept, lookbackPeriods: lookbackPeriodsOf(policy), subject: "a visual-prune backlog range",
  });
  // Read before anything is deleted, so a registry or setting the report cannot be filed with stops the pass first.
  const door = await readVisualPruneDoor(context);
  const { listing } = context;
  const before = measureDays(listing, root, candidateDays);
  const expired = visualsOlderThan(listing, root, candidateDays);
  const published = expired[0] === undefined ? new Set<string>() : await readPublishedPaths(context, collection, expired[0]);
  const candidates = expired.filter(path => !published.has(path));
  // The bytes of each file that is really gone once its delete is done.
  const gone = new Map<string, number>();
  const pass = await takeFiles(context, candidates.map(path => ({ path, day: dayOfPicture(path) })), {
    collection,
    firstKept,
    emit,
    afterDelete: path => {
      if (!existsSync(join(context.repo_root, ...path.split("/")))) gone.set(path, listing.sizeOf(path));
    },
  });
  // What fails from here on fails after the deletions, so the pass that made them is carried with it.
  try {
    let reclaimed = 0;
    for (const size of gone.values()) reclaimed += size;
    const after = before - reclaimed;
    if (after < 0) throw new TaskInputError("visual cleanup removed more bytes than its named period window held");
    const skipped = candidates.length - pass.taken.length;
    const row = VisualPruneRowSchema.parse({
      date: context.today,
      run_id: context.run_id,
      policy_months: policyMonthsOf(policy.window),
      max_deletes_per_run: fuse,
      dry_run: policy.dry_run,
      cutoff_date: firstKept,
      window_start: candidateDays[0] ?? null,
      window_end: candidateDays.at(-1) ?? null,
      candidates_found: candidates.length,
      deleted: policy.dry_run ? 0 : pass.taken.length,
      skipped_by_fuse: skipped,
      fuse_tripped: skipped > 0,
      bytes_reclaimed: before - after,
      oldest_kept: firstKept === null ? null : oldestVisual(listing, root, firstKept, gone.keys()),
      payload_bytes_before: before,
      payload_bytes_after: after,
    });
    return { ...pass, appended: await fileVisualPruneReport(context, row, door) };
  } catch (failure) {
    throw interruptPassAfter(pass, failure);
  }
}

export const VISUAL_PRUNE_TASK = { name: "visual-prune", kind: "retention", ownedLedgers: [], run: runVisualPrune } as const satisfies NamedTask;
