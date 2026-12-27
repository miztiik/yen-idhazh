/** A request whose caller leaves, or that is still running when the listener closes, is cancelled rather than finished. */
import { join } from "node:path";
import { expect, test } from "bun:test";
import { ClusterEncoderError } from "../src/cluster-errors";
import { createClusterApp } from "../src/create-cluster-app";
import { RecipeIdentity } from "../src/declare-cluster-contracts";
import { DRAW_PATH, LEASE_HEADER } from "../src/declare-cluster-paths";
import { identifyClusterRecipe, loadClusterRecipe, loadClusterSettings } from "../src/load-cluster-settings";
import type { ClusterEncoder } from "../src/read-cluster-encoder";

const ROOT = join(import.meta.dir, "../../..");
const DAY = "2026-12-10";
const oneArticleDraw = JSON.stringify({
  date: DAY, cutoff: `${DAY}T12:00:00Z`, run_id: "2026-12-10-1000", attempt: 1, lower_threshold: 0.7, gaps: [],
  articles: [{ day: DAY, article: {
    item_id: "world-01", vertical: "world", source_url: "https://example.test/one", source_id: "wire",
    source_name: "Wire", title: "Harbor berth reopens", summary: "Passengers boarded the ferry after repairs.",
    published_at: `${DAY}T08:00:00Z`, time_source: "feed", band: "high", truncated: false, rank_score: 1,
    introduced_by_run: 1,
  } }],
});
const within = (ms: number, work: Promise<unknown>) => Promise.race([work.then(() => true), Bun.sleep(ms).then(() => false)]);

// A cluster listener whose encoder never answers, so a draw stays in flight until something cancels it.
async function startStalledListener() {
  const settings = await loadClusterSettings(join(ROOT, "config/cluster-stories/settings.json"));
  const recipe = await loadClusterRecipe(ROOT, settings);
  let asked!: () => void, noticed!: () => void;
  let release: ((error: Error) => void) | undefined;
  const encoding = new Promise<void>(resolve => { asked = resolve; });
  const cancelled = new Promise<void>(resolve => { noticed = resolve; });
  const encoder: ClusterEncoder = {
    binding: {
      version: "2026-12-08", origin: "http://127.0.0.1:8796", pid: 42, lease: "cd".repeat(32),
      preset_file: "config/text-encoder/presets/embeddinggemma-2-onnx-fp32.json",
      encoder: {
        model_id: "owner/story-encoder", revision: "a".repeat(40), preset_sha256: "b".repeat(64),
        runtime: "transformers-js-onnx-fp32", dimensions: 768, max_tokens: 2048,
      },
      request_timeout_ms: 30_000, max_response_bytes: 8_388_608,
    },
    bodyBytes: 1_048_576, batchTexts: 8,
    encode: (_texts, _operation, signal) => new Promise((_resolve, reject) => {
      release = reject;
      signal.addEventListener("abort", () => { noticed(); reject(signal.reason); }, { once: true });
      asked();
    }),
  };
  const lease = "ab".repeat(settings.lease_bytes);
  let app!: ReturnType<typeof createClusterApp>;
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 0, fetch: request => app.fetch(request) });
  app = createClusterApp({
    settings: { ...settings, host: { ...settings.host, listener: { ...settings.host.listener, port: server.port! } } },
    recipe, encoder, lease,
    identity: RecipeIdentity.parse({
      recipe_sha256: identifyClusterRecipe(recipe), score_sha256: "d".repeat(64), encoder: encoder.binding.encoder,
    }),
  });
  return {
    app, encoding, cancelled,
    post: (body: string, signal?: AbortSignal) => fetch(new URL(DRAW_PATH, `http://127.0.0.1:${server.port}`), {
      method: "POST", headers: { [LEASE_HEADER]: lease, "content-type": "application/json" }, body, signal,
    }),
    // Frees an encoder that nothing cancelled, so a failing run still ends.
    async stop() {
      release?.(new ClusterEncoderError("stalled encoder released"));
      await server.stop(true);
    },
  };
}

test("a caller that leaves stops the encoding within a second and leaves the listener usable", async () => {
  const listener = await startStalledListener();
  try {
    const leaving = new AbortController();
    const sent = listener.post(oneArticleDraw, leaving.signal).catch(() => undefined);
    await listener.encoding;
    leaving.abort();
    expect(await within(1_000, listener.cancelled)).toBe(true);
    await sent;
    // An empty body is refused as invalid once the request is gone; a busy or failed listener refuses with 503.
    let reply = await listener.post("{}");
    for (let tries = 0; reply.status === 503 && tries < 100; tries++) {
      await Bun.sleep(10);
      reply = await listener.post("{}");
    }
    expect(reply.status).toBe(422);
  } finally { await listener.stop(); }
});

test("closing the listener during a draw returns within a second", async () => {
  const listener = await startStalledListener();
  try {
    const answered = listener.post(oneArticleDraw).catch(() => undefined);
    await listener.encoding;
    expect(await within(1_000, listener.app.close())).toBe(true);
    await answered;
  } finally { await listener.stop(); }
});
