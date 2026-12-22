/** Execute one represented window without retaining or publishing cluster state. */
import { parentPort, workerData } from "node:worker_threads";
import { ZodError } from "zod";
import { ClusterDeadlineError, ClusterInputError } from "./cluster-errors";
import { clusterWindowWithDiagnostics } from "./cluster-window";
import { CLUSTER_VERSION } from "./declare-cluster-paths";
import { drawStoryPairs } from "./draw-story-pairs";
import { proposeClusterState } from "./propose-cluster-state";
import { checkClusterDeadline } from "./run-cluster-work";
import type { ClusterWorkData, ClusterWorkResult } from "./run-cluster-work";

function score(input: ClusterWorkData): ClusterWorkResult {
  try {
    const { represented, recipe, identity, settings } = input;
    const deadline = checkClusterDeadline(input.expiresAt);
    if (input.route === "draw") return { result: drawStoryPairs(input.request, represented, recipe, identity, deadline) };
    const { clusters, diagnostics } = clusterWindowWithDiagnostics(input.request, represented, recipe, deadline);
    const candidate = proposeClusterState(input.request, clusters, recipe, settings);
    return { result: { version: CLUSTER_VERSION, recipe: identity, clusters, candidate, skips: represented.skips, diagnostics } };
  } catch (error) {
    if (error instanceof ClusterDeadlineError) return { error: "deadline" };
    if (error instanceof ClusterInputError || error instanceof ZodError) return { error: "request" };
    return { error: "internal" };
  }
}

if (parentPort === null) throw new Error("Cluster scorer must be owned by the listener");
parentPort.postMessage(score(workerData));
parentPort.close();
