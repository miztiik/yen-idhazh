/** Capture exact native exchanges for the authored fixture, never production input. */
import { ownedSimilarityArchive, prepareSimilarityOracle } from "./prepare-similarity-oracle";
import { measureBytes } from "@idhazh/serve-pipeline-apis/council-files";
import { rm } from "node:fs/promises";
import { runCouncilShard } from "../src/run-council-shard";

const Paths = new Set(["/apply-template", "/tokenize", "/completions"]);
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left < right ? -1 : left === right ? 0 : 1)
      .map(([key, item]) => [key, canonical(item)]));
  }
  return value;
}
export const requestDigest = (data: unknown) => measureBytes(Buffer.from(JSON.stringify(canonical(data)))).sha256;
export type Exchange = { path: string; request_sha256: string; response: string };
export function retainedNativeReply(path: string, raw: string): string {
  if (path !== "/completions") return raw;
  const reply: Record<string, unknown> = JSON.parse(raw);
  if (!Object.hasOwn(reply, "prompt")) return raw;
  const { prompt: _echo, ...evidence } = reply;
  return JSON.stringify(evidence);
}

if (import.meta.main) {
  const [address, destination] = Bun.argv.slice(2);
  if (!address || !/^http:\/\/127\.0\.0\.1:\d+$/.test(address) || !destination) {
    throw new Error("Pass the owned loopback native address and a private recording path");
  }
  const properties = await fetch(`${address}/props`, { signal: AbortSignal.timeout(3000) });
  const { model_alias } = await properties.json() as { model_alias?: string };
  const loaded = await Bun.file("config/models/qwen3.8-9b-q5km-distill.json").json();
  if (!properties.ok || model_alias !== loaded.summarizer.id) throw new Error("Wrong model alias for the native oracle");
  const exchanges: Exchange[] = [];
  const recorder = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 255, async fetch(request, server) {
    const path = new URL(request.url).pathname;
    if (request.method !== "POST" || !Paths.has(path)) return new Response(null, { status: 404 });
    server.timeout(request, 0);
    const raw = await request.text();
    const request_sha256 = requestDigest(JSON.parse(raw));
    const reply = await fetch(`${address}${path}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: raw,
      timeout: false, redirect: "error", signal: request.signal,
    });
    const response = await reply.text();
    if (!reply.ok) return new Response(null, { status: reply.status });
    exchanges.push({ path, request_sha256, response: retainedNativeReply(path, response) });
    return new Response(response, { headers: { "Content-Type": "application/json" } });
  } });
  const directory = await ownedSimilarityArchive();
  try {
    const oracle = await prepareSimilarityOracle({ directory, nativeOrigin: `http://127.0.0.1:${recorder.port}` });
    oracle.verify();
    const code = await runCouncilShard({ root: oracle.root, env: oracle.workerEnv, signal: new AbortController().signal });
    if (code !== 0) throw new Error(`Similarity caller refused the recording fixture (exit ${code})`);
    const output = await oracle.judged();
    const build = process.env.LLAMA_CPP_BUILD;
    if (!build || !/^b\d+$/.test(build)) throw new Error("Name the executing build with LLAMA_CPP_BUILD");
    await Bun.write(destination, Bun.gzipSync(JSON.stringify({
      build, model_sha256: loaded.summarizer.sha256, platform: process.platform,
      exchanges,
    })));
    console.log(JSON.stringify({ build, platform: process.platform, exchanges: exchanges.length, verdicts: output.verdict.length }));
  } finally {
    await recorder.stop(true);
    await rm(directory.scratch, { recursive: true });
  }
}
