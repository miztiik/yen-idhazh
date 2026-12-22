/** Which files under the declared trial roots are too old? */
import type { EmitGardenerEvent } from "./declare-gardener-event-sink";
import type { TaskContext } from "./declare-task-context";
import type { NamedTask } from "./declare-task-function";
import { TaskInputError } from "./declare-task-errors";
import type { Pass } from "./declare-task-pass";
import { periodsInRange, scheduledRange } from "./choose-period-inputs";
import { dropEmptyTrialFolders } from "./drop-empty-trial-folders";
import { STATE_DIRNAME } from "./name-ledger-folders";
import { addUtcDays } from "./name-utc-periods";
import { filesNamed } from "./read-named-trees";
import { retentionPolicyOf } from "./read-retention-policy";
import { trialDayOf } from "./read-trial-day";
import { firstKeptDay, takeFiles } from "./take-retention-files";
import type { Aged } from "./take-retention-files";

// A trial run exercises production's code path and writes every ledger it would write, under a folder of its own
// beside the ledgers. Compaction owns its trial ledgers; this task owns only the declared trace folders. Its
// retention window is about disk and about a reader who opens `state/` and wonders what a folder is.
//
// Each file is dated from its path below its trial root by `trialDayOf`; a file whose path spells no day is kept,
// and a day after the wake is kept. A day is taken only when it is one the wake named, scheduled or by a person. An
// emptied trace folder is taken away with its last file, so the count of folders under `state/` does not only ever
// rise: each deleted file tidies its own folders as it goes, so a pass that stops part way has tidied what it deleted.

/** Take every dated file in the declared trial roots past the window, root by root. */
export async function runTrialsRetention(context: TaskContext, emit: EmitGardenerEvent): Promise<Pass> {
  const policy = retentionPolicyOf(context, TRIALS_TASK.name);
  // A trace is kept while it is less than the window's days old, so the last `days` days survive.
  const firstKept = firstKeptDay(policy.window, context.today, days => addUtcDays(context.today, -(days - 1)));
  const roots = context.owned_folders;
  const range = context.period_range ?? scheduledRange(TRIALS_TASK.name, policy, context.today);
  const namedDays = new Set(range === null ? [] : periodsInRange(range).days);
  const aged = new Map<string, Aged>();
  if (firstKept !== null) {
    for (const root of roots) {
      for (const path of filesNamed(context.listing, root)) {
        const day = trialDayOf(path.slice(root.length + 1));
        // A path inside two owned roots is one member, listed by the first.
        if (day !== null && namedDays.has(day) && day < firstKept && !aged.has(path)) aged.set(path, { path, day });
      }
    }
  }
  return takeFiles(context, aged.values(), {
    collection: STATE_DIRNAME,
    firstKept,
    emit,
    afterDelete: async path => {
      const root = roots.find(candidate => path.startsWith(`${candidate}/`));
      if (root === undefined) throw new TaskInputError("a deleted file is inside none of the trial roots it was found under");
      await dropEmptyTrialFolders(context.repo_root, root, path);
    },
  });
}

export const TRIALS_TASK = { name: "trials", kind: "retention", ownedLedgers: [], run: runTrialsRetention } as const satisfies NamedTask;
