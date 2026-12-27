/** Which ended workflow runs ran on a branch this repository no longer has, for a workflow file main no longer has? */
import type { Collection } from "./take-collection-members";
import { countPagesRead } from "./create-github-collection-api";
import type { CollectionApi } from "./create-github-collection-api";
import {
  BRANCHES_ROUTE, COLLECTION_ROUTES, PAGE_SIZE, WORKFLOWS_ROUTE, WORKFLOW_FOLDER, folderAddress, lastPageOf, memberAddress, pageAddress,
} from "./declare-github-paging";
import { TaskInputError } from "./declare-task-errors";
import { fromTheLastPage } from "./list-github-runs";
import { dayOf, readBranchPage, readBranchRunPage, readFolderPaths, readPageCount, readWorkflowPage } from "./read-github-page";
import type { BranchRunRecord, WorkflowRecord } from "./read-github-page";
import { removeCollectionMember } from "./remove-collection-member";
import { HISTORY_BRANCH as TRUNK } from "./run-history-git";

const { route } = COLLECTION_ROUTES["leftover-workflow-runs"];

// The workflows GitHub lists whose file is under the workflow folder and not on the trunk. GitHub's own
// `dynamic/...` workflows have no file there, so they are never one. GitHub lists no workflow whose file was
// removed from the trunk, so the list, and what this walk reads, do not grow with the repository's history.
async function strayWorkflows(api: CollectionApi): Promise<WorkflowRecord[]> {
  const first = await api.read(pageAddress(WORKFLOWS_ROUTE, 1));
  const listed = readWorkflowPage(first);
  for (let page = 2; page <= lastPageOf(readPageCount(first, "workflows")); page += 1) {
    listed.push(...readWorkflowPage(await api.read(pageAddress(WORKFLOWS_ROUTE, page))));
  }
  const onTrunk = new Set(readFolderPaths(await api.read(folderAddress(WORKFLOW_FOLDER, TRUNK))));
  if (onTrunk.size === 0) throw new TaskInputError(`${TRUNK} lists no workflow file, so no workflow can be told from a leftover`);
  return listed.filter(({ path }) => path.startsWith(`${WORKFLOW_FOLDER}/`) && !onTrunk.has(path));
}

async function branchNames(api: CollectionApi): Promise<ReadonlySet<string>> {
  const names = new Set<string>();
  for (let page = 1; ; page += 1) {
    const listed = readBranchPage(await api.read(pageAddress(BRANCHES_ROUTE, page)));
    listed.forEach(name => names.add(name));
    if (listed.length < PAGE_SIZE) break;
  }
  if (!names.has(TRUNK)) throw new TaskInputError(`the branches listed do not name ${TRUNK}, so no branch can be told from a deleted one`);
  return names;
}

async function* leftoverRuns(api: CollectionApi): AsyncGenerator<BranchRunRecord> {
  const workflows = await strayWorkflows(api);
  if (workflows.length === 0) return;
  const branches = await branchNames(api);
  for (const { id } of workflows) {
    const page = (number: number): Promise<unknown> => api.read(pageAddress(`${WORKFLOWS_ROUTE}/${id}/runs`, number));
    for await (const run of fromTheLastPage(await page(1), page, readBranchRunPage)) {
      if (run.completed && run.branch !== null && !branches.has(run.branch)) yield run;
    }
  }
}

/**
 * The leftover runs: ended runs of this repository, on a branch it no longer has, of a workflow whose file the trunk
 * does not hold. A run of a fork is never one. Branches are read before runs, and a branch made in between can only
 * add runs dated today, which a window of at least one day never holds. No run has a size GitHub publishes.
 */
export function createLeftoverRunsCollection(api: CollectionApi): Collection<BranchRunRecord> {
  const counted = countPagesRead(api);
  return {
    name: "leftover-workflow-runs",
    listing: () => leftoverRuns(counted.api),
    describe: record => ({ id: record.id, day: dayOf(record.created_at), size_bytes: 0, label: record.label }),
    remove: record => removeCollectionMember(counted.api, memberAddress(route, record.id)),
    pagesRead: counted.pages,
  };
}
