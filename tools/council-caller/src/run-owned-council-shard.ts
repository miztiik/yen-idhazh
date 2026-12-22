/** Keep the verified native model alive through scoring, export and the closing scrape. */
import { buildNativeModelCommand } from "@idhazh/llama-serving/build-native-model-command";
import { withOwnedNativeModel } from "@idhazh/llama-serving/own-native-model";
import { readNativeServingCounters } from "@idhazh/llama-serving/read-native-model";
import { loadCouncilCell } from "./load-council-cell";
import {
  councilModelFiles, councilRuntimeScratch, verifyCouncilWeights, withVerifiedCouncilRuntime,
} from "./prepare-council-model-assets";
import { readCouncilNativeOrigin } from "./read-council-native-origin";
import { readCouncilRuntimeRelease } from "./read-council-runtime-release";
import { recordCouncilServing } from "./record-council-judge-task";
import { runCouncilShard } from "./run-council-shard";
import { verifyCouncilWork } from "./verify-council-work";
import { errorName } from "./write-council-events";

export async function runOwnedCouncilShard(input: { root: string; env: NodeJS.ProcessEnv; signal: AbortSignal }) {
  const { root, env, signal } = input;
  const admitted = await loadCouncilCell(root, env);
  const { cell, judge, preset, preambleMs } = admitted;
  if (preset === null) return runCouncilShard(input);
  await verifyCouncilWork({ root, admitted, signal });
  const pin = readCouncilRuntimeRelease(env);
  const origin = await readCouncilNativeOrigin(root);
  const paths = await verifyCouncilWeights(root, councilModelFiles(preset), signal);
  const [weights] = paths;
  if (weights === undefined) throw new Error("Council launch has no verified weights");
  return withVerifiedCouncilRuntime({
    pin, signal, ...await councilRuntimeScratch(root),
    use: binary => withOwnedNativeModel({
      task: "Council",
      command: buildNativeModelCommand(binary, paths, preset, origin),
      origin, weights, alias: preset.id, preambleMs, signal,
      work: async model => {
        const code = await runCouncilShard({
          ...input, signal: model.signal, cancellation: signal, assertModelOwnership: model.assertOwned, modelPin: model.pin,
        });
        if (model.signal.aborted) return code;
        let body: string | null;
        try {
          body = Object.hasOwn(preset.server, "--metrics") ? await model.scrape() : null;
        } catch (error) {
          console.error("::warning title=Model serving observation::Native listener could not be reverified");
          if (code !== 0) return code;
          throw error;
        }
        const counters = body === null ? null : readNativeServingCounters(body);
        if (counters === null) {
          console.error("::warning title=Model serving observation::No complete serving counters were available");
          return code;
        }
        await recordCouncilServing({
          root, env, cell, trial: judge.status === "paused", subject: preset.id, signal: model.signal,
          reading: {
            outcome: code === 0 ? "success" : "error",
            started_at: model.startedAt, finished_at: new Date().toISOString(),
            model_load_ms: null, elapsed_ms: null, ...counters,
          },
        });
        return code;
      },
    }),
  });
}

if (import.meta.main) {
  const cancellation = new AbortController();
  const stop = () => cancellation.abort();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    process.exitCode = await runOwnedCouncilShard({ root: process.cwd(), env: process.env, signal: cancellation.signal });
  } catch (error) {
    console.error(JSON.stringify({ event: "council_owned_shard_failed", error: errorName(error) }));
    process.exitCode = 2;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
