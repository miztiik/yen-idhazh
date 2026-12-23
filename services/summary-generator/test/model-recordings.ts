/** How do offline cases load the real model declaration in an isolated config directory? */
import { randomUUID } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createChildContext, createRootContext, readTraceContext, writeTraceContext, type OperationMetadata,
} from "@idhazh/common-contracts";
import { ServingBindingSchema, SERVING_BINDING_ENV, type ServingBinding } from "@idhazh/llama-serving/binding";
import { createServingClient } from "@idhazh/llama-serving/client";
import { SERVING_API_VERSION } from "@idhazh/llama-serving/contracts";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { LLAMA_SERVING_CONTRACT_VERSION } from "@idhazh/common-contracts/schemas/llama-serving";
import { loadModelRuntime } from "../src/config/load-model-runtime.js";
import type { SendHttpRequest } from "../src/api/read-http-body.js";

export const repositoryRoot = fileURLToPath(new URL("../../../", import.meta.url));
export const committedConfig = path.join(repositoryRoot, "config");

export type ModelRecordingEntry = Record<string, unknown> & {
  id: string;
  arch: string;
  thinking_close: string | null;
  chat_template_kwargs: Record<string, unknown>;
  reasoning_delimiters: [string, string] | null;
  request_timeout_minutes: number;
  sampling: Record<string, unknown>;
};
export type RecordedNativeReply = {
  choices: { finish_reason: string; index: number; message: { content: string; reasoning_content?: string } }[];
  usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
  timings: {
    prompt_ms: number; predicted_ms: number; prompt_per_second: number; predicted_per_second: number;
    prompt_n?: number; predicted_n?: number;
  };
};

export function readJson<T = Record<string, unknown>>(relativePath: string): T {
  return JSON.parse(readFileSync(path.join(repositoryRoot, relativePath), "utf8")) as T;
}

export async function withConfig<T>(
  run: (root: string, entry: ModelRecordingEntry) => T | Promise<T>,
): Promise<T> {
  const root = path.join(repositoryRoot, "backend", "var", `summary-generator-contract-${randomUUID()}`);
  mkdirSync(root, { recursive: true });
  mkdirSync(path.join(root, "summary-generator"));
  for (const name of ["api.json", "workflow.json"]) {
    cpSync(path.join(repositoryRoot, "config", "summary-generator", name),
      path.join(root, "summary-generator", name));
  }
  mkdirSync(path.join(root, "prompts"));
  for (const name of ["generate-summary.txt", "analyze-article.txt"]) {
    cpSync(path.join(repositoryRoot, "config", "prompts", name), path.join(root, "prompts", name));
  }
  const pointer = readJson<{ models_file: string }>("config/idhazh.json");
  const entry = readJson<{ summarizer: ModelRecordingEntry }>(path.join("config", pointer.models_file)).summarizer;
  pointer.models_file = "models/independent-substitution.json";
  mkdirSync(path.join(root, "models"));
  writeFileSync(path.join(root, "idhazh.json"), JSON.stringify(pointer));
  writeEntry(root, entry);
  try {
    return await run(root, entry);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

export function writeEntry(root: string, entry: ModelRecordingEntry) {
  writeFileSync(
    path.join(root, "models", "independent-substitution.json"),
    JSON.stringify({ version: LLAMA_SERVING_CONTRACT_VERSION, summarizer: entry }),
  );
}

export async function readRecordedBinding(configRoot = committedConfig): Promise<ServingBinding> {
  const preset = await readServingPreset({ configRoot, authorityRoot: committedConfig });
  return ServingBindingSchema.parse({
    version: SERVING_API_VERSION,
    lease: "a".repeat(64),
    model_observation: {
      version: LLAMA_SERVING_CONTRACT_VERSION,
      models_file: preset.models_file, preset_sha256: preset.preset_sha256, model_id: preset.entry.id,
      files: preset.files.map(file => ({
        ...file, revision: "a".repeat(40), byte_count: 7, content_id: { kind: "sha256", digest: "a".repeat(64) },
      })),
    },
    llama_cpp_release: { build: "b1", asset: "llama-b1-bin-ubuntu-x64.tar.gz", sha256: "a".repeat(64) },
    model_process: { pid: process.pid, start_ticks: "0" },
    context: createRootContext(),
    timeout_ms: preset.request_timeout_ms,
    limits: {
      max_request_bytes: preset.settings.max_request_bytes,
      max_response_bytes: preset.settings.max_response_bytes,
      body_read_timeout_ms: preset.settings.body_read_timeout_ms,
    },
  });
}

export async function readRecordedRuntime(configRoot = committedConfig) {
  return loadModelRuntime(await readRecordedBinding(configRoot), configRoot);
}

export const servingEnvironment = (binding: ServingBinding) => ({
  [SERVING_BINDING_ENV]: JSON.stringify(binding),
});

export function replayServingReply(binding: ServingBinding, send: SendHttpRequest) {
  return (context: OperationMetadata = createRootContext(), signal = new AbortController().signal) =>
    createServingClient({
      origin: "http://127.0.0.1:8080", lease: binding.lease, timeoutMs: binding.timeout_ms,
      limits: binding.limits, context, signal,
    }, async (url, init) => {
      const request = new Request(url.href, { ...init, body: init.body ?? null, redirect: "error" });
      const response = await send(request);
      const incoming = readTraceContext(Object.fromEntries(request.headers));
      if (!incoming) throw new Error("Recorded serving request did not carry its operation context");
      const headers = new Headers(response.headers);
      for (const [key, value] of Object.entries(writeTraceContext(createChildContext(incoming)))) headers.set(key, value);
      return new Response(response.body, { status: response.status, headers });
    });
}
