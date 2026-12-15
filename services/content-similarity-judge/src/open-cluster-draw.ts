/** Call the leased cluster draw while Bun owns its encoder and listener lifetime. */
import { isDeepStrictEqual } from "node:util";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { ClusterDrawRecipe, ClusterDrawResult, ClusterDrawRequest, ClusterRefusal, DRAW_PATH, type ClusterDraw } from "./declare-cluster-draw";
import { ClusterDrawTimeout, isFatalClusterDrawFailure } from "./declare-cluster-draw-failure";
import { sameAttempt } from "./declare-similarity-preparation";
import { loadClusterEncoderTask } from "./load-cluster-encoder-task";
import type { ClusterEncoderBinding } from "./load-cluster-encoder-task";
import { ownClusterDrawProcess } from "./own-cluster-draw-process";
import type { ClusterDrawPlan } from "./read-cluster-draw-plan";
import { requireClusterRecipe } from "./read-cluster-draw-plan";

/**
 * Post one draw and read its bounded reply; the caller judges the status. Bun cuts any request that
 * receives no bytes for four to five minutes, and a draw is silent until every text is encoded, so
 * that limit is off and `plan.requestMs` is the only one.
 */
export async function requestClusterDraw(
  plan: Pick<ClusterDrawPlan, "origin" | "requestMs" | "responseBytes">,
  headers: Record<string, string>, body: string, signal: AbortSignal,
): Promise<{ status: number; data: unknown }> {
  const limit = AbortSignal.timeout(plan.requestMs);
  try {
    const response = await fetch(new URL(DRAW_PATH, plan.origin), {
      method: "POST", headers: { ...headers, "content-type": "application/json" },
      body, signal: AbortSignal.any([signal, limit]), redirect: "error", timeout: false, proxy: "",
    });
    if (response.headers.get("cache-control") !== "no-store"
      || (response.headers.get("content-encoding") ?? "identity") !== "identity") {
      await response.body?.cancel();
      throw new Error("Council draw response transport was refused");
    }
    return { status: response.status, data: await readOwnedResponse(response, plan.responseBytes) };
  } catch (error) {
    if (limit.aborted && !signal.aborted) throw new ClusterDrawTimeout(`Council draw had no reply within ${plan.requestMs} ms`);
    throw error;
  }
}

export function openClusterDraw(root: string, plan: ClusterDrawPlan, signal: AbortSignal) {
  signal.throwIfAborted();
  let accept!: (cluster: ClusterDraw) => void;
  let refuse!: (error: unknown) => void;
  const connection = new Promise<ClusterDraw>((resolve, reject) => { accept = resolve; refuse = reject; });
  void connection.catch(() => {});
  let release!: () => void;
  const released = new Promise<void>(resolve => { release = resolve; });
  const closed = new AbortController();
  let connected = false;
  let reportedStartup = false;
  const runDraw = async (binding: ClusterEncoderBinding, directory: string, encoderSignal: AbortSignal) => {
    signal.throwIfAborted();
    if (closed.signal.aborted) return 0;
    await requireClusterRecipe(plan);
    const child = ownClusterDrawProcess(root, plan, binding, directory);
    const ownerSignal = AbortSignal.any([signal, encoderSignal, child.signal]);
    let original: unknown;
    let abort: (() => void) | undefined;
    try {
      const recipe = await child.ready(ownerSignal);
      await requireClusterRecipe(plan);
      const description = ClusterDrawRecipe.parse({
        kind: "recipe", recipe, window_hours: plan.windowHours, merge_floor: plan.mergeFloor,
        cosine_weight: plan.cosineWeight, pair_budget: plan.pairBudget,
      });
      let busy = false, stopped = false;
      connected = true;
      accept({
        recipe: description,
        async draw(request, signal) {
          const cancellation = AbortSignal.any([signal, ownerSignal, closed.signal]);
          cancellation.throwIfAborted();
          if (busy || stopped) throw new Error("Council cluster draw is not available for a new request");
          const typed = ClusterDrawRequest.parse(request);
          const count = typed.articles.length;
          const body = JSON.stringify(typed);
          if (count > plan.maxArticles || count * (count - 1) / 2 > plan.maxPairs
            || Buffer.byteLength(body) > plan.requestBytes) {
            throw new Error("Council draw window exceeds its committed request bounds");
          }
          busy = true;
          let reply: Awaited<ReturnType<typeof requestClusterDraw>>;
          try {
            reply = await requestClusterDraw(plan, child.headers, body, cancellation);
          } catch (error) {
            stopped = true;
            release();
            throw error;
          } finally { busy = false; }
          if (reply.status !== 200) throw new Error(`Council draw refused: ${ClusterRefusal.parse(reply.data).code}`);
          const result = ClusterDrawResult.parse(reply.data);
          if (!isDeepStrictEqual(result.recipe, description.recipe) || !sameAttempt(result.sampling, typed)
            || result.sampling.merge_floor !== description.merge_floor || result.sampling.pair_budget !== description.pair_budget
            || result.sampling.lower_threshold !== Math.max(typed.lower_threshold, result.sampling.lower_anchor)
            || result.sampling.feedback_source !== null
            || result.histogram.stamp !== description.recipe.recipe_sha256
            || result.feedback_outcomes.length !== typed.gaps.length || result.pairs.length > description.pair_budget) {
            throw new Error("Council draw reply differs from its admitted recipe or request");
          }
          return result;
        },
      });
      await Promise.race([released, new Promise<never>((_, reject) => {
        abort = () => reject(ownerSignal.reason);
        ownerSignal.addEventListener("abort", abort, { once: true });
        if (ownerSignal.aborted) abort();
      })]);
      return 0;
    } catch (error) {
      original = error;
      throw error;
    } finally {
      if (abort !== undefined) ownerSignal.removeEventListener("abort", abort);
      try { await child.close(); }
      catch (cleanup) {
        if (original !== undefined) throw new AggregateError([original, cleanup], "Council draw and cleanup failed");
        throw cleanup;
      }
    }
  };
  const task = loadClusterEncoderTask(root).then(runTextEncoderTask =>
    runTextEncoderTask({ root, preset: plan.presetFile, command: [], signal }, runDraw)).then(code => {
    if (code !== 0) throw new Error("Council draw encoder did not shut down cleanly");
    if (!connected) refuse(new Error("Council draw closed before readiness"));
  }).catch(error => { refuse(error); throw error; });
  void task.catch(() => {});
  return {
    connection: () => connection.catch(error => {
      reportedStartup = true;
      throw error;
    }),
    async close() {
      closed.abort(new Error("Council draw closed"));
      release();
      try { await task; }
      catch (error) {
        if (!reportedStartup || connected || signal.aborted || isFatalClusterDrawFailure(error)) throw error;
      }
    },
  };
}
