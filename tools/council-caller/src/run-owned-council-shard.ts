/** Keep the verified native model alive through scoring, export and the closing scrape. */
import { join } from "node:path";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { runAdmittedServing } from "@idhazh/llama-serving/admitted-task";
import { loadCouncilCell } from "./load-council-cell";
import { readCouncilRuntimeRelease } from "./read-council-runtime-release";
import { recordCouncilServing } from "./record-council-judge-task";
import { runCouncilShard } from "./run-council-shard";
import { verifyCouncilWork } from "./verify-council-work";
import { errorName } from "./write-council-events";

export async function runOwnedCouncilShard(input: { root: string; env: NodeJS.ProcessEnv; signal: AbortSignal }) {
  const { root, env, signal } = input;
  const admitted = await loadCouncilCell(root, env);
  const { cell, judge, model, preambleMs } = admitted;
  if (model === null) return runCouncilShard(input);
  await verifyCouncilWork({ root, admitted, signal });
  const { observation, selected, server } = model;
  const release = readCouncilRuntimeRelease(env);
  const { value: code, serving } = await runAdmittedServing<number>({
    root, configRoot: join(root, "config"), modelsFile: selected.models_file, observation, release, signal, preambleMs, server,
    use: task => runCouncilShard({ ...input, signal: task.signal, cancellation: signal, serving: task }),
  });
  if (serving !== null) {
    await recordCouncilServing({
      root, env, cell, trial: judge.status === "paused", subject: selected.model_id, signal,
      reading: {
        outcome: code === 0 ? "success" : "error",
        started_at: serving.startedAt, finished_at: serving.finishedAt,
        model_load_ms: null, elapsed_ms: null, ...serving.counters,
      },
    });
  }
  return code;
}

if (import.meta.main) {
  const cancellation = new AbortController();
  const stop = () => cancellation.abort();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    process.exitCode = await runOwnedCouncilShard({ root: process.cwd(), env: process.env, signal: cancellation.signal });
  } catch (error) {
    writeEventLine({ event: "council_owned_shard_failed", error: errorName(error) });
    process.exitCode = 2;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
