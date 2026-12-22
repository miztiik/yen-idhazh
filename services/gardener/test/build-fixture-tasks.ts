/** Which small real tasks do the shard tests hand a shard, the twins of the Python fixture tasks the Python runner tests use? */
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { VisualPruneRowSchema } from "@idhazh/common-contracts";
import type { GardenerTaskTables } from "../src/declare-gardener-tasks";
import type { EmitGardenerEvent } from "../src/declare-gardener-event-sink";
import type { TaskContext } from "../src/declare-task-context";
import { GithubUnreachableError, TaskInputError } from "../src/declare-task-errors";
import type { ServedTask } from "../src/declare-task-function";
import { createPass } from "../src/declare-task-pass";
import type { Pass } from "../src/declare-task-pass";
import { fileVisualPruneReport, readVisualPruneDoor } from "../src/file-visual-prune-report";
import { filesNamed } from "../src/read-named-trees";
import { addUtcDays } from "../src/name-utc-periods";
import { createAgeWindow, takeMembers } from "../src/take-collection-members";

// A day file is `<YYYY-MM-DD>.txt` inside a day folder of a folder the task is pointed at, and its member id is its
// path in the checkout. Its names and sizes come from the task's listing, the way every shipped task learns them,
// and a live pass really deletes the file, through the same core every Gardener task uses.
function takeDayFiles(context: TaskContext, emit: EmitGardenerEvent, folders: readonly string[]): Promise<Pass> {
  const { policy } = context;
  if (policy.window.unit !== "days") throw new TaskInputError("a fixture task keeps a window in days");
  return takeMembers(
    {
      name: folders[0] ?? "no folder",
      listing: () => folders.flatMap(folder => filesNamed(context.listing, folder, ".txt")),
      describe: path => ({
        id: path, day: path.slice(path.lastIndexOf("/") + 1, -".txt".length), size_bytes: context.listing.sizeOf(path),
        label: path.slice(path.lastIndexOf("/") + 1),
      }),
      remove: path => rm(join(context.repo_root, ...path.split("/")), { force: true }),
    },
    { window: createAgeWindow({ today: context.today, days: policy.window.value }), ceiling: policy.max_deletes_per_run, dryRun: policy.dry_run, emit },
  );
}

// The one pass a fixture task hands back when it walked nothing: its folder, its ceiling and whether it was live.
function walkedNothing(context: TaskContext, collection: string): Pass {
  return createPass({
    collection, since: null, until: null, ceiling: context.policy.max_deletes_per_run, dry_run: context.policy.dry_run, seen: 0, selected: 0,
    taken: [], bytes_freed: 0, stopped_because: "exhausted", resume_from: null,
  });
}

/** The retention task of a day-file fixture: takes the day files its window no longer keeps from the folders it owns. */
export const OLD_DAYS_TASK: ServedTask = { kind: "retention", ownedLedgers: [], run: (context, emit) => takeDayFiles(context, emit, context.owned_folders) };

/** A task that also takes from a folder it only reads, which is what the ownership check exists to stop. */
export const WANDERER_NEIGHBOUR = "state/neighbour";
export const WANDERER_TASK: ServedTask = {
  kind: "retention", ownedLedgers: [], run: (context, emit) => takeDayFiles(context, emit, [...context.owned_folders, WANDERER_NEIGHBOUR]),
};

/** A task whose service is down: it throws, before any member, an error that is a cause outside the code. */
export const BROKEN_TASK: ServedTask = {
  kind: "retention", ownedLedgers: [], run: () => { throw new GithubUnreachableError(); },
};

/** The text a defect's message carries, the way a row fetched from the open web could reach an exception. */
export const HOSTILE_MESSAGE = "no member carries created_at; one row read 'Breaking: click https://example.invalid/now'";

/** A task whose own code is wrong: it throws, before any member, and its message quotes fetched text. */
export const DEFECT_TASK: ServedTask = {
  kind: "retention", ownedLedgers: [], run: () => { throw new RangeError(HOSTILE_MESSAGE); },
};

/** The compaction of a fixture: it names its folder, fetches it, writes one summary file inside it and deletes nothing. */
export const COMPACTION_TASK: ServedTask = {
  kind: "compaction", ownedLedgers: [],
  run: async context => {
    const [folder] = context.policy.owns;
    if (folder === undefined) throw new TaskInputError("the fixture compaction owns a folder");
    await (await context.listing.name([folder])).fetch([folder]);
    const written = `${folder}/${context.today}.summary`;
    if (!context.policy.dry_run) {
      await mkdir(dirname(join(context.repo_root, ...written.split("/"))), { recursive: true });
      await writeFile(join(context.repo_root, ...written.split("/")), `compacted on ${context.today}\n`);
    }
    return { ...walkedNothing(context, folder), written: [written] };
  },
};

// One visual-prunes row through the ledger door, under the day it is told to cover, dry run or not: the kind of
// write the shipped visual-prune task makes, with nothing walked, so a runner test holds the report and nothing else.
function reporting(covers: (today: string) => string): ServedTask {
  return {
    kind: "retention", ownedLedgers: [],
    run: async context => {
      const [folder] = context.owned_folders;
      const row = VisualPruneRowSchema.parse({
        date: covers(context.today), run_id: context.run_id, policy_months: -1, max_deletes_per_run: 200, dry_run: context.policy.dry_run,
        cutoff_date: null, window_start: null, window_end: null, candidates_found: 0, deleted: 0, skipped_by_fuse: 0, fuse_tripped: false,
        bytes_reclaimed: 0, oldest_kept: null, payload_bytes_before: 0, payload_bytes_after: 0,
      });
      const appended = await fileVisualPruneReport(context, row, await readVisualPruneDoor(context));
      return { ...walkedNothing(context, folder ?? "no folder"), appended };
    },
  };
}

/** Files a report under the wake's day. */
export const REPORTER_TASK = reporting(today => today);
/** Files a report under yesterday, which an earlier wake already reported on. */
export const LATE_TASK = reporting(today => addUtcDays(today, -1));

/** Every fixture task, by the name of the declaration it serves; the compaction serves every declaration of its kind. */
export const FIXTURE_TASKS: GardenerTaskTables = {
  named: {
    "old-days": OLD_DAYS_TASK, rehearsal: OLD_DAYS_TASK, wanderer: WANDERER_TASK, broken: BROKEN_TASK, defect: DEFECT_TASK,
    reporter: REPORTER_TASK, astray: REPORTER_TASK, late: LATE_TASK,
  },
  shared: { compaction: COMPACTION_TASK },
};
