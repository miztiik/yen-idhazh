/** How is one ONNX build downloaded, loaded on the CPU and identified? */
import { modelInfo } from "@huggingface/hub";
import { AutoModelForCausalLM, AutoTokenizer, env, LogLevel } from "@huggingface/transformers";
import { StructuredOutputProcessor } from "@huggingface/transformers-structured-output";
import type { ServerOnnxModel } from "@idhazh/common-contracts/config-files/onnx-model";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { buildReplyTemplate } from "./build-reply-template";
import { listPartialTokens } from "./guard-reply-utf8";

async function hashFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

export async function loadModel(model: ServerOnnxModel, cacheDir: string) {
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
