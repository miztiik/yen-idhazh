/** How does the typed request boundary replay a named response without sockets? */
import { readFileSync } from "node:fs";
import path from "node:path";
import { Writable } from "node:stream";
import type { buildModelRequest } from "../../../services/summary-generator/src/services/model-request.service.js";
import { loadModelRuntime } from "../../../services/summary-generator/src/config/load-model-runtime.js";
import type { SendHttpRequest } from "../../../services/summary-generator/src/api/read-http-body.js";
import {
  readRecordedBinding, replayServingReply, repositoryRoot, servingEnvironment,
} from "../../../services/summary-generator/test/model-recordings.js";

export type RecordedCall = {
  url: string; headers: Record<string, string>; data: ReturnType<typeof buildModelRequest>;
};
type RecordedModel = {
  runtime: Awaited<ReturnType<typeof loadModelRuntime>>;
  calls: RecordedCall[];
  connectModel: ReturnType<typeof replayServingReply>;
  environment: ReturnType<typeof servingEnvironment>;
};
export async function withRecordedModel<T>(
  root: string, run: (recording: RecordedModel) => Promise<T>,
  options: { fixture?: string; waitForCalls?: number } = {},
): Promise<T> {
  const reply = readFileSync(path.join(repositoryRoot,
    options.fixture ?? "tests/fixtures/typescript-metadata/summarizer-model-response.json"));
  const calls: RecordedCall[] = [];
  const pending: ((response: Response) => void)[] = [];
  const send: SendHttpRequest = async request => {
    calls.push({
      url: request.url,
      headers: Object.fromEntries(request.headers),
      data: JSON.parse(await request.text()),
    });
    return new Promise<Response>(resolve => {
      pending.push(resolve);
      if (calls.length >= (options.waitForCalls ?? 1)) {
        for (const complete of pending.splice(0).reverse()) {
          complete(new Response(reply, { headers: { "Content-Type": "application/json" } }));
        }
      }
    });
  };
  const binding = await readRecordedBinding(root);
  return run({
    runtime: await loadModelRuntime(binding, root), calls,
    connectModel: replayServingReply(binding, send), environment: servingEnvironment(binding),
  });
}

export function recordOutput() {
  let value = "";
  const writer = new Writable({
    write(chunk, _encoding, done) { value += chunk.toString(); done(); },
  });
  return { writer, read: () => value };
}
