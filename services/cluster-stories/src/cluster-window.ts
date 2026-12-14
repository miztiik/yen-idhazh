/** Return the guarded membership, lead signals, and cluster diagnostics for one encoded window. */
import type { StoryEventDecision } from "@idhazh/common-contracts";
import { checkStoryClusterDeadline, clusterStoryMembersWithTriggers } from "./cluster-story-members";
import type { ArticleWindow, Cluster, ClusterDiagnostics, Recipe } from "./declare-cluster-contracts";
import { measureClusterTopology } from "./measure-cluster-quality";
import type { RepresentedWindow } from "./represent-articles";
import { scoreStoryWindow } from "./score-story-window";
import { summarizeStoryClusters } from "./summarize-story-clusters";
import { verifyAmbiguousJoins, type StoryPairVerifier } from "./verify-ambiguous-joins";

export function clusterWindowWithDiagnostics(
  request: ArticleWindow,
  represented: RepresentedWindow,
  recipe: Recipe,
  deadline: number,
): { clusters: Cluster[]; diagnostics: ClusterDiagnostics } {
  const started = performance.now();
  checkStoryClusterDeadline(deadline);
  const scoring = scoreStoryWindow(request, represented, recipe);
  checkStoryClusterDeadline(deadline);
  const { groups, mergesByTrigger, mergesVetoedByGuard } = clusterStoryMembersWithTriggers(
    scoring, represented.titleVectors, deadline,
  );
  checkStoryClusterDeadline(deadline);
  const clusters = summarizeStoryClusters(groups, scoring);
  checkStoryClusterDeadline(deadline);
  const todayVectors = new Map(scoring.today.map(({ article }) => [
    article.item_id, scoring.vectors.get(article.item_id)!.unit,
  ]));
  const topology = measureClusterTopology(todayVectors, clusters.map(cluster => cluster.member_item_ids));
  checkStoryClusterDeadline(deadline);
  return {
    clusters,
    diagnostics: {
      encode_elapsed_ms: represented.encodeElapsedMs ?? 0,
      cluster_elapsed_ms: Math.max(0, performance.now() - started),
      verify_elapsed_ms: 0,
      vector_cache_hits: represented.vectorCacheHits ?? 0,
      vector_cache_misses: represented.vectorCacheMisses ?? 0,
      merges_by_trigger: mergesByTrigger,
      merges_vetoed_by_guard: mergesVetoedByGuard,
      merges_verified_same_event: 0,
      merges_rejected_different_event: 0,
      merges_deferred_stage2: 0,
      topology,
    },
  };
}

export async function clusterWindowWithVerification(
  request: ArticleWindow,
  represented: RepresentedWindow,
  recipe: Recipe,
  deadline: number,
  verifier?: StoryPairVerifier | null,
  batchSize?: number,
): Promise<{ clusters: Cluster[]; diagnostics: ClusterDiagnostics; decisions: StoryEventDecision[] }> {
  return verifyAmbiguousJoins({ request, represented, recipe, deadline, verifier, batchSize });
}

export function clusterWindow(request: ArticleWindow, represented: RepresentedWindow, recipe: Recipe, deadline: number): Cluster[] {
  return clusterWindowWithDiagnostics(request, represented, recipe, deadline).clusters;
}
