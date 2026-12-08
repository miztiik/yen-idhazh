/** Start and reap the native cluster listener admitted by this Council task. */
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { z } from "zod";
import { ClusterHealth, ClusterRefusal, HEALTH_PATH, LEASE_HEADER } from "./declare-cluster-draw";
import { ClusterDrawIntegrityError } from "./declare-cluster-draw-failure";
import type { ClusterEncoderBinding } from "./load-cluster-encoder-task";
import type { ClusterDrawPlan } from "./read-cluster-draw-plan";

const NativeRecipe = z.object({
  readClusterRecipeIdentity: z.custom<(root: string, file: string) => Promise<string>>(value => typeof value === "function"),
});

async function beforeDeadline<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    })]);
  } finally { clearTimeout(timer); }
}

export function ownClusterDrawProcess(root: string, plan: ClusterDrawPlan, binding: ClusterEncoderBinding, directory: string) {
  const source = join(root, "services", "cluster-stories", "src");
  const settings = join(plan.configRoot, "cluster-stories", "settings.json");
  const lease = randomBytes(plan.leaseBytes).toString("hex");
  const child = Bun.spawn([process.execPath, join(source, "serve-cluster-api.ts"),
    "--settings", settings, "--root", root,
    "--encoder-binding", join(directory, "encoder-binding.json")],
  { cwd: root, env: { ...process.env, CLUSTER_STORIES_LEASE: lease }, stdin: "pipe", stdout: "ignore", stderr: "inherit" });
  const failed = new AbortController();
  let closing: Promise<void> | undefined;
  let admitted = false;
  void child.exited.then(() => failed.abort(new Error("Council cluster child exited")));
  const headers = { [LEASE_HEADER]: lease, "accept-encoding": "identity" };
  return {
    signal: failed.signal, headers,
    async ready(signal: AbortSignal) {
      const deadline = AbortSignal.any([signal, failed.signal, AbortSignal.timeout(plan.clusterStartupMs)]);
      for (;;) {
        deadline.throwIfAborted();
        let response: Response;
        try {
          response = await fetch(new URL(HEALTH_PATH, plan.origin), {
            headers, redirect: "error", proxy: "", signal: deadline,
          });
        } catch (error) {
          if (!(error instanceof Error) || !("code" in error)
            || !["ECONNREFUSED", "ConnectionRefused"].includes(String(error.code))) throw error;
          await sleep(plan.probeMs, undefined, { signal: deadline });
          continue;
        }
        const data = await readOwnedResponse(response, plan.responseBytes);
        if (response.status !== 200) {
          throw new Error(`Council cluster refused readiness: ${ClusterRefusal.parse(data).code}`);
        }
        const health = ClusterHealth.parse(data);
        if (health.status !== "ready" || health.pid !== child.pid
          || !isDeepStrictEqual(health.recipe.encoder, binding.encoder)
          || child.exitCode !== null || response.headers.get("cache-control") !== "no-store"
          || (response.headers.get("content-encoding") ?? "identity") !== "identity") {
          throw new ClusterDrawIntegrityError("Council cluster readiness differs from its owned encoder");
        }
        const native = NativeRecipe.parse(await import(pathToFileURL(join(source, "load-cluster-settings.ts")).href));
        const expected = await native.readClusterRecipeIdentity(root, settings);
        if (expected !== health.recipe.recipe_sha256 || child.exitCode !== null) {
          throw new ClusterDrawIntegrityError("Council cluster readiness differs from its owned recipe");
        }
        deadline.throwIfAborted();
        admitted = true;
        return health.recipe;
      }
    },
    close() {
      return closing ??= (async () => {
        let pipeFailure: unknown;
        const pipe = Promise.resolve().then(() => child.stdin.end()).catch(error => {
          if (!(error instanceof Error) || !("code" in error)
            || !["EPIPE", "ERR_STREAM_DESTROYED"].includes(String(error.code))) pipeFailure = error;
        });
        try {
          const [code] = await beforeDeadline(Promise.all([child.exited, pipe]), plan.clusterShutdownMs,
            "Council cluster shutdown exceeded its bound");
          if (code !== 0 && admitted) throw new Error("Council cluster did not shut down cleanly");
          if (pipeFailure !== undefined) throw pipeFailure;
        } catch (error) {
          if (child.exitCode === null) {
            try {
              child.kill("SIGKILL");
              await beforeDeadline(child.exited, plan.clusterReapMs, "Council cluster could not be reaped");
            } catch (cleanup) { throw new AggregateError([error, cleanup], "Council cluster cleanup failed"); }
          }
          throw error;
        }
      })();
    },
  };
}
