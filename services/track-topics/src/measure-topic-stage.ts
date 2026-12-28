/** How does one topic-job stage run as a measured task, leaving a host fingerprint and a performance row? */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createRootContext } from "@idhazh/common-contracts";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { runMachineTelemetry } from "@idhazh/host-probes/machine-telemetry";
import { TELEMETRY_RECEIPTS_VERSION, TelemetryReceiptsSchema, type TelemetryReceipts } from "./declare-telemetry-receipts";

export const PIPELINE_NAME = "track-topics";

export async function readReceipts(file: string): Promise<TelemetryReceipts | null> {
  try {
    return TelemetryReceiptsSchema.parse(JSON.parse(await readFile(file, "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function runCommand(command: readonly string[], signal: AbortSignal): Promise<number> {
  const child = Bun.spawn([...command], { stdin: "inherit", stdout: "inherit", stderr: "inherit" });
  signal.addEventListener("abort", () => child.kill(), { once: true });
  return child.exited;
}

/** The first stage captures the runner's fingerprint; later stages link to it. A failed measurement never stops a stage. */
export async function measureTopicStage(input: {
  root: string;
  directory: string;
  stage: string;
  runId: string;
  attempt: number;
  revision: string;
  signal: AbortSignal;
  command: readonly string[];
}): Promise<number> {
  let exit: Promise<number> | undefined;
  const runOnce = (signal: AbortSignal) => exit ??= runCommand(input.command, signal);
  try {
    const receiptsFile = join(input.root, input.directory, "receipts.json");
    await mkdir(join(input.root, input.directory), { recursive: true });
    const receipts = await readReceipts(receiptsFile);
    const date = receipts?.date ?? new Date().toISOString().slice(0, 10);
    const telemetry = await runMachineTelemetry({
      root: input.root,
      directory: join(input.root, input.directory, `listener-${input.stage}`),
      stateRoot: join(input.root, input.directory, "state"),
      date,
      run: { run_id: input.runId, attempt: input.attempt, started_at: new Date().toISOString(), context: createRootContext() },
      execution: {
        run_id: `${date}-${input.runId}`, attempt: input.attempt, pipeline_name: PIPELINE_NAME, task_name: input.stage,
        shard: 0, git_sha: input.revision, job: null,
      },
      opening_task_name: PIPELINE_NAME,
      ...(receipts === null ? {} : { linked_opening: { hostUnitId: receipts.host_unit_id } }),
      // The stage's work is in child processes, so this process's own CPU and memory are not the stage's.
      profile: "machine-only",
      signal: input.signal,
      executeTask: async signal => {
        const code = await runOnce(signal);
        if (code !== 0) throw new Error(`The ${input.stage} stage exited with ${code}`);
      },
    });
    const next = TelemetryReceiptsSchema.parse({
      version: TELEMETRY_RECEIPTS_VERSION, date, host_unit_id: receipts?.host_unit_id ?? telemetry.hostUnitId,
      files: [...(receipts?.files ?? []), ...telemetry.machineFiles],
    });
    await writeFile(`${receiptsFile}.tmp`, JSON.stringify(next));
    await rename(`${receiptsFile}.tmp`, receiptsFile);
  } catch (error) {
    writeLogLine(`::warning title=Topic telemetry::${input.stage}: ${error instanceof Error ? error.message : "unknown error"}`);
  }
  return runOnce(input.signal);
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const split = argv.indexOf("--");
  const { values } = parseArgs({
    args: argv.slice(0, Math.max(0, split)), options: { stage: { type: "string" }, out: { type: "string" } },
  });
  const command = argv.slice(split + 1);
  if (split < 0 || command.length === 0 || !values.stage) {
    throw new Error("Usage: measure-topic-stage --stage name [--out dir] -- command...");
  }
  const controller = new AbortController();
  const stop = () => controller.abort(new Error("The stage was cancelled"));
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  process.exitCode = await measureTopicStage({
    root: process.cwd(),
    directory: `${values.out ?? "backend/var/track-topics/run"}/telemetry`,
    stage: values.stage,
    runId: process.env.GITHUB_RUN_ID ?? "0",
    attempt: Number(process.env.GITHUB_RUN_ATTEMPT ?? "1"),
    revision: process.env.GITHUB_SHA ?? Bun.spawnSync(["git", "rev-parse", "HEAD"]).stdout.toString().trim(),
    signal: controller.signal,
    command,
  });
}
