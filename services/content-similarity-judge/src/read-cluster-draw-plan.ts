/** Read only the committed paths and limits needed to supervise the Council draw. */
import { readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import { z } from "zod";
import { decodeUtf8 } from "./read-similarity-config";
import { DrawKnobs } from "./read-similarity-preparation-settings";

const Positive = z.int().positive();
const Lifetime = z.object({
  startup_timeout_ms: Positive, force_shutdown_timeout_ms: Positive,
  host: z.object({ shutdown_timeout_ms: Positive }),
});
const Cluster = Lifetime.extend({
  recipe_file: z.string().regex(/^config\/cluster-stories\/presets\/[a-z0-9-]+\.json$/),
  encoder_settings_file: z.string().regex(/^config\/text-encoder\/[a-z0-9-]+\.json$/),
  max_articles: Positive, max_pairs: Positive, max_response_bytes: Positive, request_timeout_ms: Positive,
  host: Lifetime.shape.host.extend({ listener: z.object({ max_body_bytes: Positive }) }),
});
const Recipe = z.object({ draw: DrawKnobs });
const relative = (path: string) => path.slice("config/".length);
const read = async (root: string, path: string): Promise<unknown> => JSON.parse(decodeUtf8(await readCouncilFile(root, path)));
const readCluster = async (root: string) => Cluster.parse(await read(root, "cluster-stories/settings.json"));

export async function readClusterDrawKnobs(root: string) {
  const cluster = await readCluster(root);
  return Recipe.parse(await read(root, relative(cluster.recipe_file))).draw;
}

export async function readClusterDrawPlan(configRoot: string) {
  const cluster = await readCluster(configRoot);
  const [encoder, recipe] = await Promise.all([
    read(configRoot, relative(cluster.encoder_settings_file)).then(data => Lifetime.parse(data)),
    read(configRoot, relative(cluster.recipe_file)).then(data => Recipe.parse(data)),
  ]);
  return {
    requestBytes: cluster.host.listener.max_body_bytes, responseBytes: cluster.max_response_bytes,
    maxArticles: cluster.max_articles, maxPairs: cluster.max_pairs, pairBudget: recipe.draw.pair_budget,
    startupMs: cluster.startup_timeout_ms + encoder.startup_timeout_ms, requestMs: cluster.request_timeout_ms,
    gracefulMs: cluster.host.shutdown_timeout_ms + encoder.host.shutdown_timeout_ms,
    forcedMs: cluster.force_shutdown_timeout_ms + encoder.force_shutdown_timeout_ms,
  };
}
export type ClusterDrawPlan = Awaited<ReturnType<typeof readClusterDrawPlan>>;

export function requireClusterPlanningFit(plan: ClusterDrawPlan, nights: number, minutes: number) {
  const serviceShutdownMs = plan.gracefulMs + plan.forcedMs;
  const bridgeReapMs = plan.forcedMs;
  const serviceMs = plan.startupMs + nights * plan.requestMs + serviceShutdownMs + bridgeReapMs;
  if (nights > 0 && serviceMs >= minutes * 60_000) {
    throw new Error(`Cluster draw permits ${(serviceMs / 60_000).toFixed(2)} min for ${nights} dates against a `
      + `${minutes} min planning job that also needs setup. Reduce the date limit or price a larger planning bound.`);
  }
}
