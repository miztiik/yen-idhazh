/** Run one trusted command with a verified encoder binding and terminal evidence. */
import { mkdir, mkdtemp, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRootContext } from "@idhazh/common-contracts";
import { ServerRunSchema } from "@idhazh/serve-pipeline-apis/evidence";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { startTaskTimer } from "@idhazh/task-performance/timer";
import { emitEncoderEvent } from "./create-encoder-event";
import { ENCODER_GROUP, ENCODER_VERSION } from "./declare-encoder-contracts";
import type { EncoderBinding } from "./declare-encoder-contracts";
import { checkoutPath, loadEncoderConfig, readEncoderOptions } from "./load-encoder-config";
import { EncoderTaskError } from "./read-encoder-startup";
import { readEncoderRecording, withEncoderRecording } from "./record-encoder-task";
import type { EncoderRecorder, TaskOutcome } from "./record-encoder-task";
import { collectEncoderWork, superviseTextEncoder } from "./supervise-text-encoder";

export async function runTextEncoderTask(
  options: ReturnType<typeof readEncoderOptions> & { signal?: AbortSignal },
  execute?: (binding: EncoderBinding, directory: string, signal: AbortSignal) => Promise<number>,
): Promise<number> {
  const config = await loadEncoderConfig(options);
  const { supervision } = await loadHonoSettings(config.root, ENCODER_GROUP);
  const runCommand = execute ?? (async (_binding, directory, signal) => {
    if (options.command.some(argument => argument === "--encoder-binding" || argument.startsWith("--encoder-binding="))) {
      throw new EncoderTaskError("ENCODER_BINDING_ALREADY_SUPPLIED");
    }
    signal.throwIfAborted();
    const path = checkoutPath(config.root, join(directory, "encoder-binding.json"));
    const command = Bun.spawn([...options.command, "--encoder-binding", path], {
      cwd: config.root, stdin: "inherit", stdout: "inherit", stderr: "inherit",
    });
    let forced = false;
    let limit: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => {
      if (command.exitCode !== null || limit !== undefined) return;
      command.kill("SIGTERM");
      limit = setTimeout(() => {
        if (command.exitCode !== null) return;
        forced = true;
        command.kill("SIGKILL");
      }, supervision.shutdown_timeout_ms);
    };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      if (signal.aborted) cancel();
      const code = await command.exited;
      if (forced) throw new EncoderTaskError("ENCODER_CALLER_FORCED_EXIT");
      return command.signalCode === "SIGINT" ? 130 : command.signalCode === "SIGTERM" ? 143 : code;
    } finally {
      clearTimeout(limit);
      signal.removeEventListener("abort", cancel);
    }
  });
  const launch = options["recording-context"] === undefined ? undefined
    : await readEncoderRecording(config.root, options["recording-context"]);
  const run = ServerRunSchema.parse({
    run_id: launch?.execution.run_id ?? process.env.GITHUB_RUN_ID ?? "local",
    attempt: launch?.execution.attempt ?? Number(process.env.GITHUB_RUN_ATTEMPT ?? "1"),
    started_at: new Date().toISOString(), context: createRootContext(),
  });
  const workRoot = join(config.root, "backend", "var");
  await mkdir(workRoot, { recursive: true });
  const directory = await mkdtemp(join(workRoot, "encode-texts-"));
  const relative = checkoutPath(config.root, directory);
  const startupCancellation = new AbortController();
  const commandCancellation = new AbortController();
  let caller: Promise<number> | undefined;
  let cancelledExit: number | undefined;
  const stop = (code: number) => {
    cancelledExit ??= code;
    const error = new EncoderTaskError("ENCODER_CANCELLED");
    if (caller === undefined) startupCancellation.abort(error);
    commandCancellation.abort(error);
  };
  const interrupt = () => stop(130);
  const terminate = () => stop(143);
  options.signal?.addEventListener("abort", interrupt, { once: true });
  if (options.signal?.aborted) interrupt();
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", terminate);
  const invoke = async (recorder?: EncoderRecorder) => {
    const evidence = collectEncoderWork();
    const finish = startTaskTimer();
    let outcome: TaskOutcome = "error";
    try {
      const code = await superviseTextEncoder({
        config, run, directory: relative, signal: startupCancellation.signal, evidence,
        request(binding, ownerSignal) {
          return caller = runCaller(binding, AbortSignal.any([ownerSignal, commandCancellation.signal]));
        },
      });
      if (evidence.completed === undefined) throw new EncoderTaskError("ENCODER_EVIDENCE_INCOMPLETE");
      return cancelledExit ?? code;
    } catch (error) {
      if (caller !== undefined) await Promise.allSettled([caller]);
      outcome = cancelledExit === undefined ? "error" : "cancelled";
      if (cancelledExit !== undefined && error === startupCancellation.signal.reason) return cancelledExit;
      throw error;
    } finally {
      const timing = finish();
      try { await recorder?.record(outcome, timing, evidence.completed); }
      catch {
        emitEncoderEvent("text-encoder.lifecycle",
          { version: ENCODER_VERSION, phase: "failed", code: "PERFORMANCE_FAILED" }, run.context);
      }
    }

    async function runCaller(binding: EncoderBinding, signal: AbortSignal) {
      const closeProfile = await recorder?.profile(binding.pid, signal);
      const path = join(directory, "encoder-binding.json");
      let captured = false;
      try {
        await writeFile(path, JSON.stringify(binding), { flag: "wx", mode: 0o600 });
        captured = true;
        const result = await runCommand(binding, directory, signal);
        outcome = signal.aborted || result === 130 || result === 143 ? "cancelled" : result === 0 ? "success" : "error";
        return result;
      } finally {
        if (signal.aborted) outcome = "cancelled";
        try { await closeProfile?.(outcome); }
        finally { if (captured) await unlink(path); }
      }
    }
  };
  try {
    return launch === undefined ? await invoke()
      : await withEncoderRecording({ root: config.root, directory: relative, run, launch, execute: invoke });
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", terminate);
    options.signal?.removeEventListener("abort", interrupt);
  }
}

if (import.meta.main) {
  try {
    const options = readEncoderOptions(Bun.argv.slice(2), true);
    if (options.help) {
      process.stdout.write("Usage: bun run src/run-text-encoder-task.ts [--root DIR] [--settings FILE] [--preset FILE] [--assets DIR] [--recording-context FILE] -- COMMAND [ARGS]\n");
    } else {
      process.exitCode = await runTextEncoderTask(options);
    }
  } catch (error) {
    emitEncoderEvent("text-encoder.lifecycle",
      { version: ENCODER_VERSION, phase: "failed", code: "TASK_FAILED" }, createRootContext());
    process.exitCode = error instanceof EncoderTaskError && error.code === "ENCODER_CANCELLED" ? 130 : 1;
  }
}
