/** Describe, prepare or run one serving selection at the trusted workflow boundary. */
import { appendFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { createRootContext } from "@idhazh/common-contracts";
import { LlamaRuntimeReleaseSchema, ModelObservationSchema } from "@idhazh/common-contracts/schemas/llama-serving";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { readServingPreset } from "./load-serving-settings";
import { describeServingCache, prepareObservedModelAssets, SERVING_JOB_SCRATCH } from "./prepare-native-assets";
import { requireMatchingModelObservation, resolveModelObservation } from "./resolve-model-observation";
import { runAdmittedServing } from "./run-admitted-serving";
import { runTrustedServingCommand, ServingCommandFailed } from "./run-trusted-serving-command";

class ServingJobInputError extends Error {}

function readArguments(root: string, args: readonly string[]) {
  const [operation, ...rest] = args;
  if (operation !== "describe" && operation !== "prepare" && operation !== "run") {
    throw new ServingJobInputError("Usage: run-serving-job <describe|prepare|run> [--config-root path] [--models-file name] [-- command]");
  }
  const separator = rest.indexOf("--");
  const { values } = parseArgs({
    args: separator < 0 ? rest : rest.slice(0, separator),
    options: { "config-root": { type: "string", default: "config" }, "models-file": { type: "string" } },
  });
  const configRoot = resolve(root, values["config-root"]);
  const local = relative(root, configRoot);
  if (!local || local === ".." || local.startsWith(`..${sep}`) || isAbsolute(local)) {
    throw new ServingJobInputError("Serving config must be inside the job workspace");
  }
  const [command, ...argv] = separator < 0 ? [] : rest.slice(separator + 1);
  if ((operation === "run" && !command) || (operation !== "run" && separator >= 0)) {
    throw new ServingJobInputError("Only run takes a trusted command after --, and it requires one");
  }
  return { operation, configRoot, modelsFile: values["models-file"], command, argv };
}

function emitSelection(fields: { model_observation: object; model_id: string; cache_key: string; cache_paths: readonly string[] }) {
  const output = [
    `model_observation=${JSON.stringify(fields.model_observation)}`,
    `model_id=${fields.model_id}`, `cache_key=${fields.cache_key}`,
    "cache_paths<<SERVING_PATHS", ...fields.cache_paths, "SERVING_PATHS", "",
  ].join("\n");
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output, "utf8");
  else process.stdout.write(output);
}

async function main(root: string, args: readonly string[], signal: AbortSignal) {
  const { operation, configRoot, modelsFile, command, argv } = readArguments(root, args);
  const context = createRootContext();
  const release = LlamaRuntimeReleaseSchema.parse(JSON.parse(process.env.LLAMA_CPP_RELEASE ?? "null"));
  if (release.sha256 === null) throw new ServingJobInputError("The selected CPU archive has no upstream digest");
  if (process.env.LLAMA_CPP_BUILD && release.build !== process.env.LLAMA_CPP_BUILD) {
    throw new ServingJobInputError("Selected build does not match the admitted archive");
  }
  const declared = process.env.LLAMA_MODEL_OBSERVATION;
  const admitted = declared ? ModelObservationSchema.parse(JSON.parse(declared)) : undefined;
  if (operation === "run") {
    if (!command || admitted === undefined) throw new ServingJobInputError("Run requires the admitted model observation and trusted command");
    await runAdmittedServing({
      root, configRoot, modelsFile, observation: admitted, release, context, signal,
      use: task => runTrustedServingCommand(root, [command, ...argv], task),
    });
    return;
  }
  const preset = await readServingPreset({ configRoot, modelsFile, authorityRoot: join(root, "config") });
  const { settings } = preset;
  if (operation === "describe") {
    const observation = admitted === undefined ? await resolveModelObservation({ preset, settings, signal, context })
      : requireMatchingModelObservation(preset, admitted);
    emitSelection({
      model_observation: observation, model_id: observation.model_id, ...describeServingCache(observation, release),
    });
  } else {
    if (admitted === undefined) throw new ServingJobInputError("Prepare requires the admitted model observation");
    await prepareObservedModelAssets({
      root, scratch: join(root, SERVING_JOB_SCRATCH), preset, observation: admitted, release, settings, signal, context,
    });
  }
}

if (import.meta.main) {
  const cancellation = new AbortController();
  const stop = () => cancellation.abort(new Error("The serving job was cancelled"));
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try { await main(process.cwd(), process.argv.slice(2), cancellation.signal); }
  catch (error) {
    if (error instanceof ServingCommandFailed) {
      writeLogLine("The command inside the serving task failed");
      process.exitCode = error.exitCode;
    } else if (error instanceof ServingJobInputError) {
      writeLogLine(error.message);
      process.exitCode = 1;
    } else {
      // Errors from parsers and system tools can contain local paths or credential-bearing transport details.
      writeLogLine("Serving job failed to admit, prepare or run the selected model. Check the serving events.");
      process.exitCode = 1;
    }
  } finally {
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
  }
}
