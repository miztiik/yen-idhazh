/** Keep CPU scoring off the leased listener's event loop and reap it before returning. */
import { Worker } from "node:worker_threads";
import { ClusterDeadlineError } from "./cluster-errors";
import type {
  ClusterStoriesRequest, ClusterStoriesResult, DrawStoryPairsRequest, DrawStoryPairsResult, Recipe, RecipeIdentity, Settings,
} from "./declare-cluster-contracts";
import type { RepresentedWindow } from "./represent-articles";

export type ClusterWork = { route: "cluster"; request: ClusterStoriesRequest } | { route: "draw"; request: DrawStoryPairsRequest };
export type ClusterWorkData = ClusterWork & {
  represented: RepresentedWindow; recipe: Recipe; identity: RecipeIdentity; settings: Settings;
  expiresAt: number;
};
export type ClusterWorkResult = { result: ClusterStoriesResult | DrawStoryPairsResult }
  | { error: "deadline" | "request" | "internal" };

export async function runClusterWork(input: ClusterWorkData, signal: AbortSignal): Promise<ClusterWorkResult> {
  signal.throwIfAborted();
  const worker = new Worker(new URL("./score-cluster-request.worker.ts", import.meta.url), { workerData: input });
  let abort: (() => void) | undefined;
  try {
    return await new Promise<ClusterWorkResult>((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      worker.once("message", resolve);
      worker.once("error", () => reject(new Error("Cluster scorer failed")));
      worker.once("exit", () => reject(new Error("Cluster scorer exited without a result")));
      if (signal.aborted) abort();
    });
  } finally {
    if (abort !== undefined) signal.removeEventListener("abort", abort);
    await worker.terminate();
  }
}

export function checkClusterDeadline(expiresAt: number) {
  const remaining = expiresAt - (performance.timeOrigin + performance.now());
  if (remaining <= 0) throw new ClusterDeadlineError("Cluster deadline elapsed");
  return performance.now() + remaining;
}
