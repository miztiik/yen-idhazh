/** How is one ONNX build downloaded, loaded on the CPU and identified? */
import { downloadFile, modelInfo } from "@huggingface/hub";
import { AutoModelForCausalLM, AutoTokenizer, env, LogLevel, ModelRegistry } from "@huggingface/transformers";
import { StructuredOutputProcessor } from "@huggingface/transformers-structured-output";
import type { ServerOnnxModel } from "@idhazh/common-contracts/config-files/onnx-model";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { buildReplyTemplate } from "./build-reply-template";
import { listPartialTokens } from "./guard-reply-utf8";
import { setInt8Math } from "./set-int8-math";

async function hashFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

async function fetchGraph(repo: string, revision: string, path: string) {
  const blob = await downloadFile({ repo, path, revision });
  return blob && Buffer.from(await blob.arrayBuffer());
}

/** The library loads a cached graph as it is, so each graph is fetched and set before the load. */
async function prepareGraphs(model: ServerOnnxModel, revision: string, cacheDir: string, int8: boolean) {
  const files = await ModelRegistry.get_model_files(model.repo, { revision, device: "cpu", dtype: model.dtype });
  for (const file of files.filter(name => name.endsWith(".onnx"))) {
    const path = join(cacheDir, model.repo, revision, file);
    const cached = existsSync(path) ? await readFile(path) : null;
    // The list can name a part the repository does not ship, such as a vision encoder.
    const graph = cached ?? await fetchGraph(model.repo, revision, file);
    if (graph === null) continue;
    const set = setInt8Math(graph, int8);
    if (cached?.equals(set)) continue;
    await mkdir(dirname(path), { recursive: true });
    await writeFile(`${path}.partial`, set);
    await rename(`${path}.partial`, path);
  }
}

export async function loadModel(model: ServerOnnxModel, cacheDir: string, int8: boolean) {
  env.cacheDir = cacheDir;
  env.allowLocalModels = false;
  env.useBrowserCache = false;
  env.logLevel = LogLevel.ERROR;
  // Pinned to the commit read now, so the recorded files are the ones loaded.
  const { sha } = await modelInfo({ name: model.repo, additionalFields: ["sha"] });
  const weights = new Set<string>();
  const options = {
    revision: sha,
    progress_callback: (event: { status: string; file?: string }) => {
      if (event.status === "done" && event.file?.startsWith("onnx/")) weights.add(event.file);
    },
  };
  const tokenizer = await AutoTokenizer.from_pretrained(model.repo, options);
  if (!tokenizer.response_template && model.reasoning && model.reply_start) {
    tokenizer.response_template = buildReplyTemplate({
      start: model.reply_start, open: model.reasoning.open, close: model.reasoning.close,
      endOfTurn: String(tokenizer.eos_token),
    });
  }
  await prepareGraphs(model, sha, cacheDir, int8);
  // The text-only class reads no vision or audio weights.
  const lm = await AutoModelForCausalLM.from_pretrained(model.repo, {
    ...options,
    device: "cpu",
    dtype: model.dtype,
    // The repository's config says how many data files each graph has; `true` would fetch only the first.
    use_external_data_format: model.external_data ? undefined : false,
    session_options: { intraOpNumThreads: model.cpu_threads },
  });
  StructuredOutputProcessor.warmup(tokenizer);
  const partialTokens = listPartialTokens(tokenizer);
  const files = [];
  for (const file of [...weights].sort()) {
    const path = join(cacheDir, model.repo, sha, file);
    files.push({ path: file, bytes: (await stat(path)).size, sha256: await hashFile(path) });
  }
  const onnxruntime = env.backends.onnx.versions?.node;
  if (!onnxruntime) throw new Error("The native ONNX Runtime version is unavailable");
  return {
    model, tokenizer, lm, partialTokens,
    identity: {
      revision: sha, files, runtime_versions: { transformers_js: env.version, onnxruntime_node: onnxruntime },
    },
  };
}
export type LoadedModel = Awaited<ReturnType<typeof loadModel>>;
