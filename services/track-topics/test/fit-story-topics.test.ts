/** Binds the TypeScript protocol to the Python worker; CI sets TRACK_TOPICS_WORKER_TEST after installing it. */
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadTrackTopicsSettings } from "../src/declare-topic-settings";
import { fitStoryTopics } from "../src/fit-story-topics";

const root = join(import.meta.dir, "../../..");
const enabled = process.env.TRACK_TOPICS_WORKER_TEST === "1";

// A stand-in for the text encoder: deterministic vectors at the only boundary the worker calls out to.
const hashVector = (text: string) => {
  const bytes = createHash("shake256", { outputLength: 768 }).update(text).digest();
  return Array.from(bytes, byte => byte / 255 - 0.5);
};

test.skipIf(!enabled)("the worker fits separate topics and asks its parent for word vectors", async () => {
  const themes = ["flood river dam water rescue", "chip factory semiconductor export tariff", "election vote ballot poll turnout"];
  const documents: string[] = [];
  const vectors: number[][] = [];
  themes.forEach((theme, t) => {
    const centre = hashVector(theme);
    for (let i = 0; i < 40; i++) {
      documents.push(`${theme} report ${t}-${i}`);
      vectors.push(hashVector(`${theme}-${i}`).map((noise, k) => centre[k]! + noise * 0.2));
    }
  });
  const settings = await loadTrackTopicsSettings(root);
  const tiny = { ...settings, topics: { ...settings.topics,
    umap: { ...settings.topics.umap, n_neighbors: 10 },
    hdbscan: { ...settings.topics.hdbscan, min_cluster_size: 10 }, sweep: [{ min_cluster_size: 5, min_samples: 4 }] } };
  const directory = await mkdtemp(join(tmpdir(), "track-topics-"));
  let asked = 0;
  try {
    const fit = await fitStoryTopics({
      root, directory, documents, vectors, settings: tiny, signal: AbortSignal.timeout(600_000),
      embed: async texts => { asked += texts.length; return texts.map(hashVector); },
    });
    expect(fit.topics).toHaveLength(documents.length);
    expect(Object.keys(fit.keywords).length).toBeGreaterThanOrEqual(2);
    expect(fit.sweep).toHaveLength(2);
    expect(asked).toBeGreaterThan(0);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 900_000);
