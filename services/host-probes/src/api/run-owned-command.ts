/** How does one trusted workflow command run, with a stop signal passed on to it and its exit code handed back? */

// The variables a measured run hands its child. A command that did not ask for a recording must not inherit a stale one:
// several Python modules change behaviour when the origin is present.
const MACHINE_API_ENV = [
  "IDHAZH_MACHINE_API_ORIGIN", "IDHAZH_MACHINE_API_STATE_ROOT", "IDHAZH_MACHINE_API_TIMEOUT_MS",
  "IDHAZH_MACHINE_API_MAX_RESPONSE_BYTES", "IDHAZH_MACHINE_PROCESS_PINS",
] as const;

export function withoutMachineApiEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const copy = { ...env };
  for (const name of MACHINE_API_ENV) delete copy[name];
  return copy;
}

export function openCommandRun(input: { root: string; env: NodeJS.ProcessEnv }) {
  const cancellation = new AbortController();
  let signalChild: ((signal: NodeJS.Signals) => void) | undefined;
  let commandExit: Promise<number> | undefined;
  let cancelledExit: number | undefined;
  const stop = (signal: "SIGINT" | "SIGTERM", exitCode: number) => {
    if (signalChild !== undefined) signalChild(signal);
    else {
      cancelledExit ??= exitCode;
      cancellation.abort(new Error("Workflow stopped before work started"));
    }
  };
  const interrupt = () => stop("SIGINT", 130);
  const terminate = () => stop("SIGTERM", 143);
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", terminate);
  return {
    // Aborts when the workflow is stopped before the command has started.
    signal: cancellation.signal,
    get cancelledExit(): number | undefined { return cancelledExit; },
    get started(): boolean { return commandExit !== undefined; },
    // Starts the command once; every later call returns that run's exit code.
    execute(argv: readonly string[], settings: Record<string, string> = {}): Promise<number> {
      if (commandExit !== undefined) return commandExit;
      if (cancelledExit !== undefined) return Promise.resolve(cancelledExit);
      commandExit = (async () => {
        const owned = Bun.spawn([...argv], {
          cwd: input.root, env: { ...input.env, ...settings }, stdin: "inherit", stdout: "inherit", stderr: "inherit",
        });
        signalChild = signal => { if (owned.exitCode === null) owned.kill(signal); };
        const code = await owned.exited;
        if (owned.signalCode === "SIGINT") return 130;
        if (owned.signalCode === "SIGTERM") return 143;
        return code;
      })();
      return commandExit;
    },
    release() {
      process.off("SIGINT", interrupt);
      process.off("SIGTERM", terminate);
    },
  };
}
