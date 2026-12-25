/** How is one collection member deleted, where one already gone counts as deleted? */
import { classifyError } from "./classify-task-error";
import type { CollectionApi } from "./create-github-collection-api";

/**
 * One DELETE. A 404 or 410 is success arriving late: somebody else deleted the member, or an earlier pass did
 * and its record was lost. Which answers mean that is the classifier's, the one table every caller reads, and
 * every other answer goes to the pass that asked, which reads it the same way. Absorbed here rather than in the
 * pass, so a walk that counts its own deletes counts this one too.
 */
export async function removeCollectionMember(api: CollectionApi, path: string): Promise<void> {
  try {
    await api.remove(path);
  } catch (failure) {
    if (classifyError(failure) === "gone") return;
    throw failure;
  }
}
