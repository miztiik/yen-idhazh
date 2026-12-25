/** How does one runner test its task on every configured model, under the machine's measurement? */
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createRootContext } from "@idhazh/common-contracts";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { withMachineSession } from "@idhazh/host-probes/machine-session";
import { readVerifiedHostFingerprintFile } from "@idhazh/host-probes/machine-telemetry";
import { loadModelPreset } from "@idhazh/serve-small-model/settings";
import { TASKS, TaskNameSchema, TEST_VERSION, ShardResultSchema } from "./declare-test-contracts";
import type { ModelResult, ShardResult, TaskName } from "./declare-test-contracts";
import { loadTaskPlan, loadTestSettings, readTestArticles } from "./load-test-run";
import { renderShardSummary } from "./render-summary";
import { runModel } from "./run-model";

const PIPELINE = "small-model-test";

type Workflow = { run_id: string; attempt: number; git_sha: string; job: string };

async function runShard(root: string, task: TaskName, out: string, workflow: Workflow, env: NodeJS.ProcessEnv) {
  const settings = await loadTestSettings(root);
  const plan = await loadTaskPlan(root, settings, task);
  const articles = await readTestArticles(settings, env.GITHUB_EVENT_PATH);
  const stop = new AbortController();
  const home = join(root, "backend", "var", "small-model-tests", "runtime");
  const run = (preset: string, signal = stop.signal) =>
    runModel({ root, home, preset, plan, articles, settings, signal });

  const date = new Date().toISOString().slice(0, 10);
  const execution = {
    run_id: `${date}-${workflow.run_id}`, attempt: workflow.attempt, pipeline_name: PIPELINE,
    shard: TASKS.indexOf(task), git_sha: workflow.git_sha, job: workflow.job,
  };
  const directory = join(root, "backend", "var", "small-model-tests", task);
  const stateRoot = join(directory, "state");
  const models: ModelResult[] = [];
  let host: ShardResult["host"] = null;
  try {
    await mkdir(directory, { recursive: true });
    await withMachineSession({
      root, directory, stateRoot, date, execution, awaitRequestSettlement: true,
      run: { run_id: workflow.run_id, attempt: workflow.attempt, started_at: new Date().toISOString(), context: createRootContext() },
      use: async session => {
        const opening = await session.captureOpening(task).catch(error => {
          writeLogLine(`::warning title=Host fingerprint::${error instanceof Error ? error.message : "unavailable"}`);
          return undefined;
        });
        if (opening !== undefined) {
          const { row } = await readVerifiedHostFingerprintFile({
            stateRoot, configRoot: join(root, "config"), date, receipt: opening.file,
            execution: { ...execution, task_name: task },
          });
          host = {
            cpu_model: row.cpu_model, cpu_logical_processors: row.cpu_logical_processors,
            machine_memory_total_mib: row.machine_memory_total_mib, fingerprint: row.fingerprint,
          };
        }
        for (const preset of settings.presets) {
          // The preset's model id is always a valid task name; its file name need not be.
          const id = await loadModelPreset(root, preset).then(model => model.id, () => "unreadable-preset");
          let result: ModelResult | undefined;
          // Runs once however timing goes: a reading that cannot be recorded must not run the model again.
          const runOnce = async (signal = stop.signal) => result ??= await run(preset, signal);
          try {
            await session.timeTask({
              task_name: `${task}-${id}`.slice(0, 64), hostUnitId: opening?.hostUnitId ?? null, profile: "machine-only",
              outcomeOf: (model: ModelResult) => model.error === null ? "success" : "error",
              executeTask: runOnce,
            });
          } catch (error) {
            writeLogLine(`::warning title=Task timing::${error instanceof Error ? error.message : "unavailable"}`);
          }
          models.push(await runOnce());
        }
      },
    });
  } catch (error) {
    // Measurement must not cost the answers: finish the models it did not time.
    writeLogLine(`::warning title=Task timing::${error instanceof Error ? error.message : "unavailable"}`);
  }
  for (const preset of settings.presets.slice(models.length)) models.push(await run(preset));

  const result = ShardResultSchema.parse({
    version: TEST_VERSION, task, run_id: workflow.run_id, attempt: workflow.attempt, git_sha: workflow.git_sha,
    measured_at: new Date().toISOString(), host, models,
  });
  await mkdir(out, { recursive: true });
  await writeFile(join(out, `shard-${task}.json`), JSON.stringify(result, null, 2));
  if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY, renderShardSummary(result));
  return result.models.every(model => model.error === null) ? 0 : 1;
}

if (import.meta.main) {
  const { values } = parseArgs({
    args: Bun.argv.slice(2), strict: true, allowPositionals: false,
    options: { task: { type: "string" }, out: { type: "string" } },
  });
  const env = process.env;
  if (!values.out || !env.GITHUB_RUN_ID || !env.GITHUB_SHA) {
    throw new Error("Usage in a workflow job: --task <name> --out <directory>");
  }
  process.exitCode = await runShard(process.cwd(), TaskNameSchema.parse(values.task), resolve(values.out), {
    run_id: env.GITHUB_RUN_ID, attempt: Number(env.GITHUB_RUN_ATTEMPT ?? 1), git_sha: env.GITHUB_SHA,
    job: env.GITHUB_JOB ?? "shard",
  }, env);
}
