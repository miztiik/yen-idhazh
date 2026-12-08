/** Supervise the private cluster draw bridge without adopting an existing listener. */
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { ClusterDrawRecipe, ClusterDrawReply, ClusterDrawRequest, type ClusterDraw } from "./declare-cluster-draw";
import { sameAttempt } from "./declare-similarity-preparation";
import type { ClusterDrawPlan } from "./read-cluster-draw-plan";
import { decodeUtf8 } from "./read-similarity-config";

async function bounded<T>(work: Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel: (() => void) | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      cancel = () => reject(signal?.reason);
      if (signal?.aborted) cancel();
      else signal?.addEventListener("abort", cancel, { once: true });
      timer = setTimeout(() => reject(new Error("Council draw bridge exceeded its time bound")), ms);
    })]);
  } finally {
    clearTimeout(timer);
    if (cancel !== undefined) signal?.removeEventListener("abort", cancel);
  }
}

export function openClusterDraw(root: string, plan: ClusterDrawPlan, signal: AbortSignal) {
  const python = join(root, "services", "cluster-stories", ".venv",
    ...(process.platform === "win32" ? ["Scripts", "python.exe"] : ["bin", "python"]));
  const owner = join(root, "services", "text-encoder", "src", "run-text-encoder-task.ts");
  signal.throwIfAborted();
  const opened = performance.now();
  const child = Bun.spawn([
    process.execPath, "run", "--no-install", owner, "--root", root, "--preset", plan.presetFile,
    "--", python, "-m", "cluster_stories.council_draw", "--root", root,
  ], { cwd: root, stdin: "pipe", stdout: "pipe", stderr: "inherit" });
  const reader = child.stdout.getReader();
  let remainder: Uint8Array = new Uint8Array();
  async function readFrame(): Promise<unknown> {
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const newline = remainder.indexOf(10);
      const chunk = newline < 0 ? remainder : remainder.subarray(0, newline);
      size += chunk.byteLength;
      if (size > plan.responseBytes) throw new Error("Council draw bridge exceeded its response bound");
      chunks.push(chunk);
      if (newline >= 0) {
        remainder = remainder.subarray(newline + 1);
        return JSON.parse(decodeUtf8(Buffer.concat(chunks, size)));
      }
      const next = await reader.read();
      if (next.done) throw new Error("Council draw bridge ended without a reply");
      remainder = next.value;
    }
  }

  let busy = true, stopped = false, used = false;
  const recipe = bounded(readFrame(), plan.startupMs, signal).then(data => {
    const result = ClusterDrawRecipe.parse(data);
    if (result.pair_budget !== plan.pairBudget) throw new Error("Council draw budget changed after planning");
    return result;
  }).catch(error => {
    stopped = true;
    throw error;
  }).finally(() => { busy = false; });
  void recipe.catch(() => {});

  return {
    async connection(): Promise<ClusterDraw> {
      const description = await recipe;
      return {
        recipe: description,
        async draw(request, cancellation) {
          cancellation.throwIfAborted();
          if (busy || stopped) throw new Error("Council draw bridge is not available for a new request");
          const typed = ClusterDrawRequest.parse(request);
          const count = typed.articles.length;
          const frame = Buffer.from(JSON.stringify(typed));
          if (count > plan.maxArticles || count * (count - 1) / 2 > plan.maxPairs || frame.byteLength > plan.requestBytes) {
            throw new Error("Council draw window exceeds its committed request bounds");
          }
          const timeout = plan.requestMs + (used ? 0 : Math.max(0, plan.startupMs - (performance.now() - opened)));
          used = true;
          busy = true;
          let data: unknown;
          try {
            data = await bounded((async () => {
              child.stdin.write(frame);
              child.stdin.write("\n");
              await child.stdin.flush();
              return readFrame();
            })(), timeout, cancellation);
          } catch (error) {
            stopped = true;
            if (child.exitCode === null) child.kill("SIGTERM");
            throw error;
          } finally { busy = false; }
          const reply = ClusterDrawReply.parse(data);
          if (reply.kind === "refused") throw new Error(`Council draw refused: ${reply.code}`);
          const { result } = reply;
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
      };
    },
    async close() {
      if (busy && child.exitCode === null) child.kill("SIGTERM");
      const pipe = Promise.resolve().then(() => child.stdin.end()).catch(error => {
        if (child.exitCode === null && !stopped && !signal.aborted) throw error;
      });
      try {
        const [code] = await bounded(Promise.all([child.exited, pipe]), plan.shutdownMs);
        if (code !== 0 && !stopped && !signal.aborted) throw new Error("Council draw bridge did not shut down cleanly");
      } catch (error) {
        if (child.exitCode === null) {
          child.kill("SIGKILL");
          await bounded(child.exited, plan.reapMs);
        }
        throw error;
      } finally { await reader.cancel(); }
    },
  };
}
