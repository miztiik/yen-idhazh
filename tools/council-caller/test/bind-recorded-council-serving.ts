/** Carry the recorded model observation through the real lease contract without fetching a model. */
import { join } from "node:path";
import { createRootContext, CouncilSelectionSchema } from "@idhazh/common-contracts";
import { ServingBindingSchema } from "@idhazh/llama-serving/binding";
import { createServingClient } from "@idhazh/llama-serving/client";
import { SERVING_API_VERSION } from "@idhazh/llama-serving/contracts";
import { createServingApp } from "../../../services/llama-serving/src/create-serving-app";
import type { NativeServingTransport } from "../../../services/llama-serving/src/native-transport";
import { recordedGuardrails } from "./replay-guardrails-replies";

export async function bindRecordedCouncilServing(env: NodeJS.ProcessEnv, signal: AbortSignal) {
  const selection = CouncilSelectionSchema.parse(JSON.parse(env.COUNCIL_SELECTION!));
  const model = selection.judges.find(judge => judge.tenant === env.COUNCIL_TENANT)?.model;
  if (!model || !("model_observation" in model) || model.model_observation === null) throw new Error("Missing recorded observation");
  const { build } = await recordedGuardrails();
  const context = createRootContext();
  const binding = ServingBindingSchema.parse({
    version: SERVING_API_VERSION, model_observation: model.model_observation,
    llama_cpp_release: { build, asset: `llama-${build}-bin-ubuntu-x64.tar.gz`, sha256: null },
    model_process: { pid: process.pid, start_ticks: "1" }, context,
    lease: "b".repeat(64), timeout_ms: 60_000,
    limits: { max_request_bytes: 65_536, max_response_bytes: 65_536, body_read_timeout_ms: 1_000 },
  });
  const { files, preset_sha256, model_id } = binding.model_observation;
  const refuse = async (): Promise<never> => { throw new Error("No model exchange is expected"); };
  function app(host: string | (() => string), complete: NativeServingTransport["complete"] = refuse) {
    return createServingApp({
      host, lease: binding.lease, context, signal, limits: binding.limits,
      readiness: { model_id, preset_sha256, weights_sha256: files[0].content_id.digest, runtime_build: build,
        context_tokens: 16_384, slots: 1, chat_template: null },
      transport: { render: refuse, tokenize: refuse, slots: refuse, complete, stream: refuse },
    });
  }
  const port = 18_084, origin = `http://127.0.0.1:${port}`;
  const inMemory = app(new URL(origin).host);
  const client = createServingClient({ origin, lease: binding.lease, timeoutMs: binding.timeout_ms, limits: binding.limits,
    context, signal }, async (url, { body, ...init }) => inMemory.fetch(new Request(url, {
      ...init, ...(body === undefined ? {} : { body }),
    })));
  return { binding, client, app };
}

export async function withRecordedCouncilServing<T>(input: {
  root: string; env: NodeJS.ProcessEnv; signal: AbortSignal; complete?: NativeServingTransport["complete"];
  use: (serving: Awaited<ReturnType<typeof bindRecordedCouncilServing>>) => Promise<T>;
}) {
  const serving = await bindRecordedCouncilServing(input.env, input.signal);
  let host: string;
  const app = serving.app(() => host, input.complete);
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: request => app.fetch(request) });
  host = `127.0.0.1:${server.port}`;
  try {
    const path = join(input.root, "config", "hono-server.json");
    const settings = await Bun.file(path).json();
    settings.listeners["llama-serving"].port = server.port;
    await Bun.write(path, JSON.stringify(settings));
    return await input.use(serving);
  } finally {
    await server.stop(true);
    await app.close();
  }
}
