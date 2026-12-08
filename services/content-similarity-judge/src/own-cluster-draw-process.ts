/** Start and reap only the Python cluster listener admitted by this Council task. */
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { ClusterHealth, ClusterRefusal, HEALTH_PATH, LEASE_HEADER } from "./declare-cluster-draw";
import { ClusterDrawIntegrityError } from "./declare-cluster-draw-failure";
import type { ClusterEncoderBinding } from "./load-cluster-encoder-task";
import type { ClusterDrawPlan } from "./read-cluster-draw-plan";

async function beforeDeadline<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    })]);
  } finally { clearTimeout(timer); }
}

// psutil is the cluster runtime's existing process-identity dependency. Windows
// virtualenv redirectors own one interpreter child; killing the redirector alone leaks it.
const WINDOWS_PROCESS = `
import json, sys, psutil
parent = psutil.Process(int(sys.argv[1]))
children = parent.children()
if sys.argv[2] == "verify":
    pid = int(sys.argv[3])
    print(json.dumps(pid == parent.pid or any(child.pid == pid for child in children)))
else:
    for child in children:
        try:
            child.kill()
            child.wait(timeout=float(sys.argv[3]))
        except psutil.NoSuchProcess:
            pass
    print("true")
`;

export function ownClusterDrawProcess(root: string, plan: ClusterDrawPlan, binding: ClusterEncoderBinding, directory: string) {
  const python = join(root, "services", "cluster-stories", ".venv",
    ...(process.platform === "win32" ? ["Scripts", "python.exe"] : ["bin", "python"]));
  const lease = randomBytes(plan.leaseBytes).toString("hex");
  const child = Bun.spawn([python, "-m", "cluster_stories",
    "--settings", join(plan.configRoot, "cluster-stories", "settings.json"), "--root", root,
    "--encoder-binding", join(directory, "encoder-binding.json")],
  { cwd: root, env: { ...process.env, CLUSTER_STORIES_LEASE: lease }, stdin: "pipe", stdout: "ignore", stderr: "inherit" });
  const failed = new AbortController();
  let closing: Promise<void> | undefined;
  let admitted = false;
  void child.exited.then(() => failed.abort(new Error("Council cluster child exited")));
  const headers = { [LEASE_HEADER]: lease, "accept-encoding": "identity" };
  const windowsProcess = async (mode: "verify" | "stop", value: number) => {
    const probe = Bun.spawn([python, "-c", WINDOWS_PROCESS, String(child.pid), mode, String(value)], {
      cwd: root, stdin: "ignore", stdout: "pipe", stderr: "ignore",
    });
    try {
      const [code, output] = await beforeDeadline(Promise.all([probe.exited, new Response(probe.stdout).text()]),
        plan.clusterReapMs, "Council cluster interpreter inspection exceeded its bound");
      if (code !== 0 || output.trim() !== "true") {
        throw new ClusterDrawIntegrityError("Council cluster interpreter ownership could not be verified");
      }
    } finally {
      if (probe.exitCode === null) {
        probe.kill("SIGKILL");
        await beforeDeadline(probe.exited, plan.clusterReapMs, "Council cluster interpreter inspector could not be reaped");
      }
    }
  };
  return {
    signal: failed.signal, headers,
    async ready(signal: AbortSignal) {
      const deadline = AbortSignal.any([signal, failed.signal, AbortSignal.timeout(plan.clusterStartupMs)]);
      for (;;) {
        deadline.throwIfAborted();
        let response: Response;
        try {
          response = await fetch(new URL(HEALTH_PATH, plan.origin), {
            headers, redirect: "error", signal: deadline,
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
        if (health.status !== "ready" || !isDeepStrictEqual(health.recipe.encoder, binding.encoder)
          || child.exitCode !== null || response.headers.get("cache-control") !== "no-store") {
          throw new ClusterDrawIntegrityError("Council cluster readiness differs from its owned encoder");
        }
        if (process.platform === "win32") await windowsProcess("verify", health.pid);
        else if (health.pid !== child.pid) throw new ClusterDrawIntegrityError("Council cluster readiness belongs to a different child");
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
            let cleanup: unknown;
            try { if (process.platform === "win32") await windowsProcess("stop", plan.clusterReapMs / 1000); }
            catch (failure) { cleanup = failure; }
            if (child.exitCode === null) child.kill("SIGKILL");
            try { await beforeDeadline(child.exited, plan.clusterReapMs, "Council cluster could not be reaped"); }
            catch (failure) { cleanup = cleanup === undefined ? failure : new AggregateError([cleanup, failure]); }
            if (cleanup !== undefined) throw new AggregateError([error, cleanup], "Council cluster cleanup failed");
          }
          throw error;
        }
      })();
    },
  };
}
