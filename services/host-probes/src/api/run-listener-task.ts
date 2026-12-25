/** Does a trusted command run only while a private machine listener is up, and never when the listener will not start? */
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { openCommandRun, withoutMachineApiEnv } from "./run-owned-command";
import { readFailureCode, withMachineListener } from "./with-machine-listener";

function warn(stage: string, error: unknown) {
  writeLogLine(`::warning title=Machine listener::${stage}: ${readFailureCode(error, "MACHINE_LISTENER_UNAVAILABLE")}`);
}

export async function runListenerTask(input: {
  root: string; env: NodeJS.ProcessEnv; command: readonly string[];
}): Promise<number> {
  const { root, command } = input;
  if (command.length === 0) throw new Error("A trusted workflow command is required");
  const attempt = Number(input.env.GITHUB_RUN_ATTEMPT);
  const run = openCommandRun({ root, env: withoutMachineApiEnv(input.env) });
  try {
    // The command reads the committed listener address. None of the measured run's variables reach it: their
    // presence switches on recording in Python modules that this wrapper does not ask for.
    return await withMachineListener({
      root, signal: run.signal, warn,
      run: {
        run_id: input.env.GITHUB_RUN_ID ?? `listener-${crypto.randomUUID()}`,
        attempt: Number.isSafeInteger(attempt) && attempt > 0 ? attempt : 1,
      },
      request: () => run.execute(command),
    });
  } catch (error) {
    if (run.cancelledExit !== undefined) return run.cancelledExit;
    if (run.started) {
      warn("listener failed after the command started", error);
      return await run.execute(command);
    }
    writeLogLine(
      `::error title=Machine listener::the command was not run because the listener did not start: `
      + readFailureCode(error, "MACHINE_LISTENER_UNAVAILABLE"),
    );
    return 1;
  } finally {
    run.release();
  }
}

if (import.meta.main) {
  const args = Bun.argv.slice(2);
  process.exitCode = await runListenerTask({
    root: process.cwd(), env: process.env, command: args[0] === "--" ? args.slice(1) : args,
  });
}
