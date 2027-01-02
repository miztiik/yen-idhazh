/** How does the daily job run Thinkle once, measured, and leave the result for the job that records it? */
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createRootContext } from "@idhazh/common-contracts";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { runMachineTelemetry, type ServingMeasurement } from "@idhazh/host-probes/machine-telemetry";
import type { PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { createThinkleCaller } from "./call-thinkle-api";
import { countModelUse } from "./count-model-use";
import {
  PIPELINE_NAME, RESULT_FILE, THINKLE_RESULT_VERSION, ThinkleRunResultSchema, type ThinkleRunResult,
} from "./declare-thinkle-contracts";
import { loadThinkleConfig } from "./load-thinkle-config";
import { runDailyThinkle, type DailyThinkle } from "./run-daily-thinkle";
import { startThinkleApi } from "./serve-thinkle-api";

/** A failed measurement never stops the run; a failed run fails the job. */
async function measured(input: {
  root: string; directory: string; today: string; runId: string; attempt: number; revision: string;
  work: () => Promise<DailyThinkle>; servingReading: () => ServingMeasurement | null;
}): Promise<{ result: DailyThinkle; telemetry: PersistedLedgerFile[] }> {
  let done: Promise<DailyThinkle> | undefined;
  const once = () => done ??= input.work();
  let telemetry: PersistedLedgerFile[] = [];
  try {
    const recorded = await runMachineTelemetry({
      root: input.root,
      directory: join(input.directory, "listener"),
      stateRoot: join(input.directory, "state"),
      date: input.today,
      run: { run_id: input.runId, attempt: input.attempt, started_at: new Date().toISOString(), context: createRootContext() },
      execution: {
        run_id: `${input.today}-${input.runId}`, attempt: input.attempt, pipeline_name: PIPELINE_NAME,
        task_name: "write", shard: 0, git_sha: input.revision, job: null,
      },
      // The model runs in the server's process, so this process's own CPU and memory are not the run's.
      profile: "machine-only",
      servingReading: () => {
        const measurement = input.servingReading();
        return measurement === null ? null : { task_name: "serve-thinkle", measurement };
      },
      executeTask: async () => { await once(); },
    });
    telemetry = recorded.machineFiles;
  } catch (error) {
    writeLogLine(`::warning title=Thinkle telemetry::${error instanceof Error ? error.message : "unknown error"}`);
  }
  return { result: await once(), telemetry };
}

export async function runThinkleTask(input: {
  root: string; directory: string; date: string; runId: string; attempt: number; revision: string;
}): Promise<ThinkleRunResult> {
  const { root, directory, date } = input;
  const today = new Date().toISOString().slice(0, 10);
  const { settings } = await loadThinkleConfig(root);
  const preset = await readServingPreset({ configRoot: join(root, "config"), modelsFile: settings.models_file });
  await mkdir(directory, { recursive: true });
  const use = countModelUse();
  const server = await startThinkleApi(root, use.add);
  try {
    const { result, telemetry } = await measured({
      ...input, today,
      servingReading: () => use.reading(preset.entry.id),
      work: () => runDailyThinkle({
        date, runId: `${today}-${input.runId}`, settings, model: preset.entry.id,
        call: createThinkleCaller(`http://${settings.api.hostname}:${server.port}`),
        signal: AbortSignal.timeout(settings.time_limit_minutes * 60_000),
      }),
    });
    const held = ThinkleRunResultSchema.parse({ version: THINKLE_RESULT_VERSION, ...result, telemetry });
    const path = join(directory, RESULT_FILE);
    await writeFile(`${path}.tmp`, `${JSON.stringify(held)}\n`);
    await rename(`${path}.tmp`, path);
    return held;
  } finally {
    await server.stop();
  }
}

if (import.meta.main) {
  const { values } = parseArgs({
    args: process.argv.slice(2), options: { date: { type: "string" }, out: { type: "string" } },
  });
  const root = process.cwd();
  const result = await runThinkleTask({
    root,
    directory: join(root, values.out ?? "backend/var/thinkle/run"),
    date: values.date || new Date().toISOString().slice(0, 10),
    runId: process.env.GITHUB_RUN_ID ?? "0",
    attempt: Number(process.env.GITHUB_RUN_ATTEMPT ?? "1"),
    revision: process.env.GITHUB_SHA ?? Bun.spawnSync(["git", "rev-parse", "HEAD"]).stdout.toString().trim(),
  });
  writeLogLine(JSON.stringify({ status: result.row.status, block_reason: result.row.block_reason }));
}
