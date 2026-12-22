/** How does a retention task take files from its own folders, one at a time, under its ceiling? */
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { TaskWindow } from "@idhazh/common-contracts";
import type { EmitGardenerEvent } from "./declare-gardener-event-sink";
import type { TaskContext } from "./declare-task-context";
import { createPass } from "./declare-task-pass";
import type { Pass } from "./declare-task-pass";
import { addUtcDays, dayBounds, isMonthStem, oldestMonthKept } from "./name-utc-periods";
import { createMemberWindow, takeMembers } from "./take-collection-members";

// Every retention task walks files - a published month copy, a digest fragment, a trace, a published picture.
// Which files are old enough is each task's own question, and it is answered in the task. What they share is
// here: each file is one member of `takeMembers`, named by its repository path, dated by the day it records, and
// deleted with anything the task asks to clean up after it.
//
// A task hands on only the files past its boundary. `takeMembers` reads each member before it holds it to the
// window, and each task walks its listing the way the pass it replaced walked the disk and yields only what is
// old enough. A member's size is the listing's, so nothing is opened to weigh it.
//
// A window becomes one day: the oldest one kept. A month window keeps whole calendar months back to
// `oldestMonthKept`; a day window is counted the way the ledger's own reader counts it, which the task says; a
// window that keeps for ever takes nothing at all.

/** One file past the boundary - a repository path, POSIX - and the `YYYY-MM-DD` day it records. */
export type Aged = Readonly<{ path: string; day: string }>;

/**
 * The oldest day a window keeps, or null when it keeps every day there will ever be. `daysBack` is how this
 * task's ledger counts a window of days, because the readers disagree and each prune has always matched its own
 * reader: a day's digest fragments are kept for `today` and the window's days before it, while a trace is kept
 * while it is less than seven days old.
 */
export function firstKeptDay(window: TaskWindow, today: string, daysBack: (days: number) => string): string | null {
  switch (window.unit) {
    case "forever": return null;
    case "days": return daysBack(window.value);
    case "months": return `${oldestMonthKept(today, window.value)}-01`;
  }
}

/** The oldest `YYYY-MM` a window keeps whole; null keeps every month. A window of days keeps the whole month its oldest day falls in. */
export function firstKeptMonth(window: TaskWindow, today: string): string | null {
  switch (window.unit) {
    case "forever": return null;
    case "days": return addUtcDays(today, -window.value).slice(0, 7);
    case "months": return oldestMonthKept(today, window.value);
  }
}

/** `tree`, when the runner handed it to this task to walk, else null: a task never walks a folder it was not given, not even its own ledger's. */
export function ownedTree(context: TaskContext, tree: string): string | null {
  const relative = tree.replace(/\/+$/, "");
  return context.owned_folders.includes(relative) ? relative : null;
}

/** The first day of a `YYYY-MM` month, or null for no month at all. */
export function firstDayOf(month: string | null): string | null {
  return month === null ? null : `${month}-01`;
}

export type TakeFilesOptions = Readonly<{
  collection: string;
  // The oldest day the window keeps, so the record's `until` is the day before it. Null keeps every day, which takes nothing and reads nothing.
  firstKept: string | null;
  // Runs after each delete, for a task whose tree keeps a folder per day.
  afterDelete?: (path: string) => void | Promise<void>;
  // Runs ahead of each delete of a live pass and may refuse it by throwing: a task that writes a summary before
  // the files it replaces go writes it there, so a summary that will not read back stops the pass with those files in place.
  beforeDelete?: (item: Aged) => void | Promise<void>;
  emit: EmitGardenerEvent;
}>;

/**
 * Delete each aged file in the order given, up to the declaration's ceiling. Every file handed in is already
 * older than `firstKept`, so the window only confirms it. A period range a person named, or the scheduled
 * window the runner built, narrows the window to it.
 */
export async function takeFiles(context: TaskContext, aged: Iterable<Aged>, options: TakeFilesOptions): Promise<Pass> {
  const idleOutcome = context.operator_range === null ? "not-due" : "outside-range";
  const { policy } = context;
  if (options.firstKept === null) {
    return createPass({
      collection: options.collection, since: null, until: null, ceiling: policy.max_deletes_per_run, dry_run: policy.dry_run,
      seen: 0, selected: 0, taken: [], bytes_freed: 0, stopped_because: "exhausted", resume_from: null, idle_outcome: idleOutcome,
    });
  }
  const span = (() => {
    if (context.period_range === null) return createMemberWindow({ until: addUtcDays(options.firstKept, -1) });
    const [start, end] = context.period_range;
    if (!isMonthStem(start)) return createMemberWindow({ since: start, until: end });
    const [first, last] = dayBounds(start, end);
    return createMemberWindow({ since: first, until: last });
  })();
  const taken = await takeMembers(
    {
      name: options.collection,
      listing: () => aged,
      describe: item => ({ id: item.path, day: item.day, size_bytes: context.listing.sizeOf(item.path), label: item.path.slice(item.path.lastIndexOf("/") + 1) }),
      remove: async item => {
        await options.beforeDelete?.(item);
        // A file decided on by its name alone may never have been downloaded. The deletion lands from its name,
        // so there may be nothing on disk to remove, and that is not an error.
        await rm(join(context.repo_root, ...item.path.split("/")), { force: true });
        await options.afterDelete?.(item.path);
      },
    },
    { window: span, ceiling: policy.max_deletes_per_run, dryRun: policy.dry_run, emit: options.emit },
  );
  return { ...taken, idle_outcome: idleOutcome };
}
