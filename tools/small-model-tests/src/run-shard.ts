/** How does one runner test its task on every configured model, under the machine's measurement? */
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createRootContext } from "@idhazh/common-contracts";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { withMachineSession } from "@idhazh/host-probes/machine-session";
import type { MachineSession } from "@idhazh/host-probes/machine-session";
import { readVerifiedHostFingerprintFile } from "@idhazh/host-probes/machine-telemetry";
import { TASKS, TaskNameSchema, TEST_VERSION, ShardResultSchema } from "./declare-test-contracts";
import type { ModelResult, ShardResult, TaskName } from "./declare-test-contracts";
import { loadTaskPlan, loadTestSettings, readArticleSet } from "./load-test-run";
import { renderShardSummary } from "./render-summary";
import { runModel } from "./run-model";
import type { TimeReply } from "./run-model";

const PIPELINE = "small-model-test";

type Workflow = { run_id: string; attempt: number; git_sha: string; job: string };

const warn = (title: string, error: unknown) =>
  writeLogLine(`::warning title=${title}::${error instanceof Error ? error.message : "unavailable"}`);

/** Time each reply through Task Performance; a reading that cannot be recorded never asks the model again. */
export function timeRepliesWith(session: Pick<MachineSession, "timeTask">, hostUnitId: string | null): TimeReply {
  return async (taskName, ask) => {
    let asked: Awaited<ReturnType<typeof ask>> | undefined;
    const once = async () => asked ??= await ask();
    try {
      const timed = await session.timeTask({
        task_name: taskName.slice(0, 64), hostUnitId, executeTask: once,
        outcomeOf: answer => answer.error === null ? "success" : "error",
      });
      return { ...await once(), elapsed_ms: timed.performanceRow?.elapsed_ms ?? null };
    } catch (error) {
      warn("Task timing", error);
      return once();
    }
  };
}

async function runShard(root: string, task: TaskName, articlesPath: string, out: string, workflow: Workflow) {
  const settings = await loadTestSettings(root);
  const plan = await loadTaskPlan(root, settings, task);
  const { articles } = await readArticleSet(articlesPath);
  const stop = new AbortController();
  const home = join(root, "backend", "var", "small-model-tests", "runtime");
  const run = (preset: string, timeReply: TimeReply) =>
    runModel({ root, home, preset, plan, articles, settings, signal: stop.signal, timeReply });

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
          warn("Host fingerprint", error);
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
        const timeReply = timeRepliesWith(session, opening?.hostUnitId ?? null);
        for (const preset of settings.presets) models.push(await run(preset, timeReply));
      },
    });
  } catch (error) {
    // Measurement must not cost the answers: finish the models it did not time.
    warn("Task timing", error);
  }
  for (const preset of settings.presets.slice(models.length)) models.push(await run(preset, (_name, ask) => ask()));

  const result = ShardResultSchema.parse({
    version: TEST_VERSION, task, run_id: workflow.run_id, attempt: workflow.attempt, git_sha: workflow.git_sha,
    measured_at: new Date().toISOString(), system_prompt: plan.system, host, models,
  });
  await mkdir(out, { recursive: true });
  await writeFile(join(out, `shard-${task}.json`), JSON.stringify(result, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, renderShardSummary(result));
  return result.models.every(model => model.error === null) ? 0 : 1;
}

if (import.meta.main) {
  const { values } = parseArgs({
    args: Bun.argv.slice(2), strict: true, allowPositionals: false,
    options: { task: { type: "string" }, articles: { type: "string" }, out: { type: "string" } },
  });
  const env = process.env;
  if (!values.out || !values.articles || !env.GITHUB_RUN_ID || !env.GITHUB_SHA) {
    throw new Error("Usage in a workflow job: --task <name> --articles <file> --out <directory>");
  }
  process.exitCode = await runShard(process.cwd(), TaskNameSchema.parse(values.task), resolve(values.articles),
    resolve(values.out), {
      run_id: env.GITHUB_RUN_ID, attempt: Number(env.GITHUB_RUN_ATTEMPT ?? 1), git_sha: env.GITHUB_SHA,
      job: env.GITHUB_JOB ?? "shard",
    });
}
