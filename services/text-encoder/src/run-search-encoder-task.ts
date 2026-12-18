/** Run one trusted command with the verified search encoder's binding in its environment, or without it when allowed. */
import { createRootContext } from "@idhazh/common-contracts";
import { ServerRunSchema } from "@idhazh/serve-pipeline-apis/evidence";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { emitSearchEvent } from "./create-search-event";
import { SEARCH_BINDING_VARIABLE, SEARCH_GROUP, SEARCH_VERSION } from "./declare-search-contracts";
import { SearchTaskError } from "./read-search-startup";
import { superviseSearchEncoder } from "./supervise-search-encoder";

async function runSearchEncoderTask(command: string[], allowUnencoded: boolean): Promise<number> {
  // A binding that is already present was not made for this run, so no caller may inherit it.
  if (command.length === 0 || process.env[SEARCH_BINDING_VARIABLE] !== undefined) {
    throw new SearchTaskError("SEARCH_INVALID_CALLER");
  }
  const root = process.cwd();
  const server = await loadHonoSettings(root, SEARCH_GROUP);
  const run = ServerRunSchema.parse({
    run_id: process.env.GITHUB_RUN_ID ?? "local", attempt: Number(process.env.GITHUB_RUN_ATTEMPT ?? "1"),
    started_at: new Date().toISOString(), context: createRootContext(),
  });
  const controller = new AbortController();
  let interruptedExit: number | undefined;
  // Set before the command is spawned, so a command that could not be spawned is not tried a second time.
  let commandTried = false;
  let callerExit: number | undefined;
  const interrupt = (code: number) => () => {
    interruptedExit ??= code;
    controller.abort(new SearchTaskError("SEARCH_CANCELLED"));
  };
  const onInterrupt = interrupt(130);
  const onTerminate = interrupt(143);

  async function runCaller(signal: AbortSignal, binding?: string) {
    signal.throwIfAborted();
    commandTried = true;
    const caller = Bun.spawn(command, {
      stdin: "inherit", stdout: "inherit", stderr: "inherit",
      env: binding === undefined ? process.env : { ...process.env, [SEARCH_BINDING_VARIABLE]: binding },
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stopCaller = () => {
      if (caller.exitCode !== null || caller.signalCode !== null || timer !== undefined) return;
      caller.kill("SIGTERM");
      timer = setTimeout(() => {
        if (caller.exitCode === null && caller.signalCode === null) caller.kill("SIGKILL");
      }, server.supervision.forced_exit_timeout_ms);
    };
    signal.addEventListener("abort", stopCaller, { once: true });
    if (signal.aborted) stopCaller();
    try {
      const code = await caller.exited;
      return caller.signalCode === "SIGINT" ? 130 : caller.signalCode === "SIGTERM" ? 143 : code;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", stopCaller);
    }
  }

  process.on("SIGINT", onInterrupt);
  process.on("SIGTERM", onTerminate);
  try {
    return await superviseSearchEncoder({
      root, server, run, signal: controller.signal,
      async request(binding, lost) {
        // Allowed to run unencoded, the command finishes even if the encoder is lost; otherwise losing it stops the command.
        callerExit = await runCaller(allowUnencoded ? controller.signal : lost, JSON.stringify(binding));
        return callerExit;
      },
    });
  } catch {
    if (interruptedExit !== undefined) return interruptedExit;
    emitSearchEvent("search-encoder.lifecycle", {
      version: SEARCH_VERSION, phase: "failed", code: commandTried ? "TASK_FAILED" : "STARTUP_FAILED",
    }, run.context);
    if (!allowUnencoded) return 1;
    // The command was already tried: its own exit code is the result and it is never run a second time.
    if (commandTried) return callerExit ?? 1;
    const code = await runCaller(controller.signal);
    return interruptedExit ?? code;
  } finally {
    process.off("SIGINT", onInterrupt);
    process.off("SIGTERM", onTerminate);
  }
}

if (import.meta.main) {
  try {
    const args = Bun.argv.slice(2);
    const allowUnencoded = args[0] === "--allow-unencoded";
    const [separator, ...command] = allowUnencoded ? args.slice(1) : args;
    if (separator !== "--") throw new SearchTaskError("SEARCH_INVALID_CALLER");
    process.exitCode = await runSearchEncoderTask(command, allowUnencoded);
  } catch {
    emitSearchEvent("search-encoder.lifecycle",
      { version: SEARCH_VERSION, phase: "failed", code: "TASK_FAILED" }, createRootContext());
    process.exitCode = 1;
  }
}
