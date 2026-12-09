/** Return the guarded membership and lead signals for one encoded window. */
import { checkStoryClusterDeadline, clusterStoryMembers } from "./cluster-story-members";
import type { ArticleWindow, Cluster, Recipe } from "./declare-cluster-contracts";
import type { RepresentedWindow } from "./represent-articles";
import { scoreStoryWindow } from "./score-story-window";
import { summarizeStoryClusters } from "./summarize-story-clusters";

export function clusterWindow(request: ArticleWindow, represented: RepresentedWindow, recipe: Recipe, deadline: number): Cluster[] {
  checkStoryClusterDeadline(deadline);
  const scoring = scoreStoryWindow(request, represented, recipe);
  checkStoryClusterDeadline(deadline);
  const groups = clusterStoryMembers(scoring, represented.titleVectors, deadline);
  checkStoryClusterDeadline(deadline);
  const clusters = summarizeStoryClusters(groups, scoring);
  checkStoryClusterDeadline(deadline);
  return clusters;
}
