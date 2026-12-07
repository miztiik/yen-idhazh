/** Read bounded responses from llama-server's own loopback endpoints. */
import { get } from "node:http";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import { z } from "zod";
import { readCouncilJson } from "./council-invocation";

const AppOrigin = z.object({ model_server: z.object({ base_url: z.string() }) });
const Health = z.object({ status: z.literal("ok") });
const Identity = z.object({ model_path: z.string(), model_alias: z.string() });
const PROBE_BYTES = 1 << 20;
type NativeEndpoint = "/health" | "/props" | "/metrics";

export type CouncilNativeOrigin = { url: string; host: "127.0.0.1" | "::1"; port: number };

export async function readCouncilNativeOrigin(root: string): Promise<CouncilNativeOrigin> {
  const { model_server: { base_url } } = AppOrigin.parse(await readCouncilJson(join(root, "config"), "idhazh.json"));
  const match = /^(http:\/\/(127\.0\.0\.1|\[::1\]):([1-9]\d{0,4}))\/*$/.exec(base_url);
  const port = Number(match?.[3]);
  if (match?.[1] === undefined || port > 65535) {
    throw new Error("Council model_server.base_url must name an explicit loopback HTTP port");
  }
  return { url: match[1], host: match[2] === "[::1]" ? "::1" : "127.0.0.1", port };
}

export async function readCouncilNativeModel(
  origin: CouncilNativeOrigin, path: NativeEndpoint, timeoutMs: number, signal: AbortSignal,
): Promise<string | null> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  try {
    // A one-shot direct agent cannot use an ambient proxy, follow a redirect or reuse another listener's socket.
    const reply = await new Promise<IncomingMessage>((resolve, reject) => {
      get(new URL(path, origin.url), { agent: false, signal: deadline }, resolve).once("error", reject);
    });
    if (reply.statusCode !== 200) {
      reply.destroy();
      return null;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of reply) {
      size += chunk.length;
      if (size > PROBE_BYTES) {
        reply.destroy();
        return null;
      }
      chunks.push(chunk);
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size));
  } catch {
    signal.throwIfAborted();
    return null;
  }
}

function json(body: string | null): unknown {
  if (body === null) return null;
  try { return JSON.parse(body); }
  catch { return null; }
}

export const nativeModelReady = (body: string | null) => Health.safeParse(json(body)).success;

export function requireNativeModelIdentity(body: string, weights: string, alias: string) {
  const identity = Identity.safeParse(json(body));
  if (!identity.success || identity.data.model_path !== weights || identity.data.model_alias !== alias) {
    throw new Error("Native /props does not identify the selected model path and alias");
  }
}

const NativeCounters = {
  promptTokens: "llamacpp:prompt_tokens_total",
  promptSeconds: "llamacpp:prompt_seconds_total",
  generationTokens: "llamacpp:tokens_predicted_total",
  generationSeconds: "llamacpp:tokens_predicted_seconds_total",
  contextPeak: "llamacpp:n_tokens_max",
} as const;
const DecimalCounter = /^([+-]?)(\d+(?:\.\d*)?|\.\d+)(?:[eE]([+-]?\d+))?$/;

export function readCouncilServingCounters(body: string) {
  const names = new Set<string>(Object.values(NativeCounters));
  const samples = new Map<string, string | null>();
  for (const line of body.split(/\r?\n/)) {
    const [, name, value] = /^(\S+)(?:\s+(.*))?$/.exec(line.trim()) ?? [];
    if (name === undefined || !names.has(name)) continue;
    samples.set(name, !samples.has(name) && value !== undefined ? value : null);
  }
  function count(name: string) {
    const text = samples.get(name);
    const match = text == null ? null : DecimalCounter.exec(text);
    if (match?.[2] === undefined) return null;
    const value = Number(text);
    if (!Number.isSafeInteger(value) || value < 0) return null;
    const [whole, fraction = ""] = match[2].split(".");
    const decimalPlaces = fraction.length - Number(match[3] ?? 0);
    // Test the source digits before a fractional count can round to a safe integer.
    if (decimalPlaces > 0 && /[1-9]/.test(`${whole}${fraction}`.slice(-decimalPlaces))) return null;
    return value;
  }
  function pair(tokens: string, seconds: string) {
    const tokenCount = count(tokens);
    const text = samples.get(seconds);
    const duration = text != null && DecimalCounter.test(text) ? Number(text) : NaN;
    return tokenCount === null || !Number.isFinite(duration) || duration < 0
      ? [null, null] as const : [tokenCount, duration] as const;
  }
  const [server_prompt_tokens, server_prompt_seconds] = pair(NativeCounters.promptTokens, NativeCounters.promptSeconds);
  const [server_generation_tokens, server_generation_seconds] = pair(NativeCounters.generationTokens, NativeCounters.generationSeconds);
  const server_context_peak_tokens = count(NativeCounters.contextPeak) || null;
  return server_prompt_tokens === null && server_generation_tokens === null && server_context_peak_tokens === null ? null : {
    server_prompt_tokens, server_prompt_seconds, server_generation_tokens, server_generation_seconds, server_context_peak_tokens,
  };
}
