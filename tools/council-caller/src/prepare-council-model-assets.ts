/** Prepare and prove the exact model files and archive named by an admitted Council cell. */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import {
  buildNativeModelCacheKey, downloadNativeRuntimeArchive, installNativeRuntimeCache,
  verifyNativeWeights, withVerifiedNativeRuntime,
} from "@idhazh/llama-serving/prepare-native-assets";
import { COUNCIL_DIRECTORY, ensureCouncilDirectory } from "@idhazh/serve-pipeline-apis/council-files";
import type { CouncilModelAsset, CouncilModelPreset } from "./bind-council-model";
import { loadCouncilCell } from "./load-council-cell";
import { readCouncilRuntimeRelease } from "./read-council-runtime-release";
import { verifyCouncilWork } from "./verify-council-work";

const MODELS = "backend/models";
const SCRATCH_NAME = "native-assets";
const RUNTIME_SCRATCH = `${COUNCIL_DIRECTORY}/${SCRATCH_NAME}`;
const ARCHIVE = "llama.tar.gz";
const OPERATION = "Council model setup";
const RELEASE_DOWNLOAD = "https://github.com/ggml-org/llama.cpp/releases/download";
type RuntimeArchive = ReturnType<typeof readCouncilRuntimeRelease>;

export function verifyCouncilWeights(
  root: string, files: readonly CouncilModelAsset[], signal: AbortSignal, downloadMissing = false,
) {
  return verifyNativeWeights(files, {
    operation: OPERATION, signal,
    ensureDirectory: relative => ensureCouncilDirectory(root, relative ? `${MODELS}/${relative}` : MODELS),
    ...(downloadMissing ? {
      downloadUrl: ({ repo, revision, file }) => `https://huggingface.co/${repo}/resolve/${revision}/${file}?download=true`,
    } : {}),
  });
}

export function withVerifiedCouncilRuntime<Result>(input: {
  archive: string; pin: RuntimeArchive; scratch: string; signal: AbortSignal; use: (binary: string) => Promise<Result>;
}) {
  return withVerifiedNativeRuntime({ ...input, operation: OPERATION });
}

export function councilModelFiles(preset: CouncilModelPreset) {
  return [preset, ...preset.companion_files];
}

export async function councilRuntimeScratch(root: string) {
  const scratch = await ensureCouncilDirectory(root, RUNTIME_SCRATCH);
  return { scratch, archive: join(scratch, ARCHIVE) };
}

async function prepareCouncilModelAssets(verb: "describe" | "fetch", root: string, env: NodeJS.ProcessEnv, signal: AbortSignal) {
  const admitted = await loadCouncilCell(root, env);
  if (admitted.preset === null) throw new Error("Only a model-running Council cell may prepare assets");
  await verifyCouncilWork({ root, admitted, signal });
  const pin = readCouncilRuntimeRelease(env);
  const files = councilModelFiles(admitted.preset);
  if (verb === "describe") {
    process.stdout.write(`cache_key=${buildNativeModelCacheKey(files, pin.build)}\n`);
    return;
  }
  const parent = await ensureCouncilDirectory(root, COUNCIL_DIRECTORY);
  await mkdir(join(parent, SCRATCH_NAME), { mode: 0o700 });
  const { scratch, archive } = await councilRuntimeScratch(root);
  const setup = { scratch, archive, pin, signal, operation: OPERATION };
  await downloadNativeRuntimeArchive(`${RELEASE_DOWNLOAD}/${pin.build}/${pin.asset}`, setup);
  await verifyCouncilWeights(root, files, signal, true);
  if (env.COUNCIL_MODEL_CACHE_HIT !== "true") {
    await installNativeRuntimeCache({
      ...setup, prepareDestination: async () => join(await ensureCouncilDirectory(root, "backend"), "bin"),
    });
  }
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
    console.error(`Council model setup refused: ${typeof code === "string" ? code : error instanceof Error ? error.message : "unknown failure"}`);
    process.exitCode = 2;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
