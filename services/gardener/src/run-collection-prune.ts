/** Which members of a GitHub collection has a task's window aged out, taken from the task's own mark up to its ceiling? */
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import type { CollectionApi } from "./create-github-collection-api";
import type { EmitGardenerEvent } from "./declare-gardener-event-sink";
import type { TaskContext } from "./declare-task-context";
import { TaskInputError } from "./declare-task-errors";
import type { Pass } from "./declare-task-pass";
import { findFirstArtifactsMark, findFirstRunsMark } from "./find-first-collection-mark";
import { createRunsCollection } from "./list-github-runs";
import { createLeftoverRunsCollection } from "./list-leftover-runs";
import { readCollectionMark } from "./read-collection-mark";
import { createAgeWindow, takeMembers } from "./take-collection-members";
import { createArtifactsCollection } from "./walk-github-artifacts";

// One function serves every `collection` declaration. The declaration names its collection in `collection`, a
// closed word, and the loader refuses a declaration not named for it, so one collection has one task and one
// window. What a member is, and how one is listed or deleted, is the collection drivers'; the window, the
// ceiling and the resume point are `takeMembers`'s; where the task's last walk stopped is `readCollectionMark`'s.
// This only joins them.
//
// Artifacts and runs are walked from the task's own mark: the day its last pass with the same `dry_run` handled
// through. With no such pass in reach, GitHub's own answers say where a first walk starts. The runs are walked a
// UTC day at a time; the artifacts from the oldest end, a page at a time. Leftover runs keep no mark: a branch can
// be deleted long after its runs, so no day is ever finished, and each wake looks again.
//
// Nothing a pass takes is in the repository. It takes GitHub ids, so it writes nothing: the record row is all a
// pass leaves in the tree, on a dry run and a live one alike, and the shard holds a collection task to that.
//
// The task reads no environment. Its transport is handed in, and it never holds a token: `gh` finds its own.

export type CollectionPruneDependencies = Readonly<{ api: CollectionApi; catalog: LedgerCatalog; emit: EmitGardenerEvent }>;

/** Take up to the ceiling of members older than the window. */
export async function runCollectionPrune(context: TaskContext, dependencies: CollectionPruneDependencies): Promise<Pass> {
  const { policy } = context;
  if (policy.kind !== "collection") throw new TaskInputError(`the collection task was handed a ${policy.kind} declaration`);
  const { api, catalog, emit } = dependencies;
  const window = createAgeWindow({ today: context.today, days: policy.window.value });
  const line = window.until;
  if (line === null) throw new TaskInputError("an age window ends on a day, and this one names none");
  const readMark = () => readCollectionMark(context, policy, { catalog, emit });
  const taking = { window, ceiling: policy.max_deletes_per_run, dryRun: policy.dry_run, emit };
  switch (policy.collection) {
    case "workflow-artifacts": {
      const mark = await readMark() ?? await findFirstArtifactsMark(api, line);
      return takeMembers(createArtifactsCollection(api, { through: line, emit }), { ...taking, mark });
    }
    case "workflow-runs": {
      const mark = await readMark() ?? await findFirstRunsMark(api, line);
      return takeMembers(createRunsCollection(api, { after: mark, through: line }), { ...taking, mark });
    }
    case "leftover-workflow-runs":
      return takeMembers(createLeftoverRunsCollection(api), taking);
    default: {
      const unserved: never = policy.collection;
      throw new TaskInputError(`no driver serves the collection ${JSON.stringify(unserved)}`);
    }
  }
}
