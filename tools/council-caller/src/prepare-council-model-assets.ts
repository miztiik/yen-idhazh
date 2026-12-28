/** Prepare only the observed model and archive named by verified Council work. */
import { join } from "node:path";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { describeServingCache, prepareObservedModelAssets, SERVING_JOB_SCRATCH } from "@idhazh/llama-serving/prepare-native-assets";
import { loadCouncilCell } from "./load-council-cell";
import { readCouncilRuntimeRelease } from "./read-council-runtime-release";
import { verifyCouncilWork } from "./verify-council-work";

async function prepareCouncilModelAssets(verb: "describe" | "fetch", root: string, env: NodeJS.ProcessEnv, signal: AbortSignal) {
  const admitted = await loadCouncilCell(root, env);
  if (admitted.model === null) throw new Error("Only a model-running Council cell may prepare assets");
  await verifyCouncilWork({ root, admitted, signal });
  const release = readCouncilRuntimeRelease(env);
  const { preset, observation, preset: { settings } } = admitted.model;
  if (verb === "describe") {
    const { cache_key, cache_paths } = describeServingCache(observation, release);
    process.stdout.write(`cache_key=${cache_key}\ncache_paths<<PATHS\n${cache_paths.join("\n")}\nPATHS\n`);
    return;
  }
  await prepareObservedModelAssets({ root, scratch: join(root, SERVING_JOB_SCRATCH), preset, observation, release, settings, signal });
}

if (import.meta.main) {
  const cancellation = new AbortController();
  const stop = () => cancellation.abort();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    const [verb] = Bun.argv.slice(2);
    if (verb !== "describe" && verb !== "fetch") throw new Error("Expected describe or fetch");
    await prepareCouncilModelAssets(verb, process.cwd(), process.env, cancellation.signal);
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    writeLogLine(`Council model setup refused: ${typeof code === "string" ? code : error instanceof Error ? error.message : "unknown failure"}`);
    process.exitCode = 2;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
