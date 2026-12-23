/** Run the caller's trusted argv and await its exit before releasing the model lease. */
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { SERVING_BINDING_ENV } from "./bind-serving-client";
import type { ServingTaskClient } from "./run-serving-task";

export class ServingCommandFailed extends Error {
  constructor(readonly exitCode: number) { super("The command inside the serving task failed"); }
}

export async function runTrustedServingCommand(root: string, argv: readonly [string, ...string[]], task: ServingTaskClient) {
  const { supervision } = await loadHonoSettings(root, "llama-serving");
  task.signal.throwIfAborted();
  const child = Bun.spawn([...argv], {
    cwd: root,
    env: { ...process.env, [SERVING_BINDING_ENV]: JSON.stringify(task.binding) },
    stdin: "inherit", stdout: "inherit", stderr: "inherit",
  });
  const cleanup = Promise.withResolvers<never>();
  let terminate: ReturnType<typeof setTimeout> | undefined;
  let forced: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    if (terminate !== undefined || child.exitCode !== null || child.signalCode !== null) return;
    child.kill("SIGTERM");
    terminate = setTimeout(() => {
      child.kill("SIGKILL");
      forced = setTimeout(() => cleanup.reject(new Error("The serving command could not be reaped")), supervision.forced_exit_timeout_ms);
    }, supervision.shutdown_timeout_ms);
  };
  task.signal.addEventListener("abort", stop, { once: true });
  if (task.signal.aborted) stop();
  try {
    const exitCode = await Promise.race([child.exited, cleanup.promise]);
    task.signal.throwIfAborted();
    if (exitCode !== 0 || child.signalCode !== null) throw new ServingCommandFailed(exitCode === 0 ? 1 : exitCode);
  } finally {
    task.signal.removeEventListener("abort", stop);
    clearTimeout(terminate);
    clearTimeout(forced);
  }
}
