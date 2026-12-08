/** Read only the committed paths and limits needed to supervise the Council draw. */
import { join } from "node:path";
import { readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { z } from "zod";
import { EncoderPresetFile } from "./declare-cluster-draw";
import { decodeUtf8 } from "./read-similarity-config";
import { DrawKnobs } from "./read-similarity-preparation-settings";

const Positive = z.int().positive();
const Lifetime = z.object({
  startup_timeout_ms: Positive, force_shutdown_timeout_ms: Positive,
  host: z.object({ shutdown_timeout_ms: Positive }),
});
const Cluster = Lifetime.extend({
  recipe_file: z.string().regex(/^config\/cluster-stories\/presets\/[a-z0-9-]+\.json$/),
  max_articles: Positive, max_pairs: Positive, max_response_bytes: Positive, request_timeout_ms: Positive,
  host: Lifetime.shape.host.extend({ listener: z.object({ max_body_bytes: Positive }) }),
});
const Recipe = z.object({ draw: DrawKnobs, encoder_preset_file: EncoderPresetFile });
const relative = (path: string) => path.slice("config/".length);
const read = async (root: string, path: string): Promise<unknown> => JSON.parse(decodeUtf8(await readCouncilFile(root, path)));
const readCluster = async (root: string) => Cluster.parse(await read(root, "cluster-stories/settings.json"));

export async function readClusterDrawKnobs(root: string) {
  const cluster = await readCluster(root);
  return Recipe.parse(await read(root, relative(cluster.recipe_file))).draw;
}

export async function readClusterDrawPlan(root: string, configRoot = join(root, "config")) {
  const cluster = await readCluster(configRoot);
  const [{ supervision }, recipe] = await Promise.all([
    loadHonoSettings(root, "text-encoder"),
    read(configRoot, relative(cluster.recipe_file)).then(data => Recipe.parse(data)),
  ]);
  const clusterShutdownMs = cluster.host.shutdown_timeout_ms + cluster.force_shutdown_timeout_ms;
  const encoderShutdownMs = supervision.shutdown_timeout_ms + supervision.forced_exit_timeout_ms;
  return {
    requestBytes: cluster.host.listener.max_body_bytes, responseBytes: cluster.max_response_bytes,
    maxArticles: cluster.max_articles, maxPairs: cluster.max_pairs, pairBudget: recipe.draw.pair_budget,
    presetFile: recipe.encoder_preset_file,
    startupMs: cluster.startup_timeout_ms + supervision.readiness_timeout_ms, requestMs: cluster.request_timeout_ms,
    shutdownMs: clusterShutdownMs + encoderShutdownMs, reapMs: supervision.forced_exit_timeout_ms,
  };
}
export type ClusterDrawPlan = Awaited<ReturnType<typeof readClusterDrawPlan>>;

export function requireClusterPlanningFit(plan: ClusterDrawPlan, nights: number, minutes: number) {
  const serviceMs = plan.startupMs + nights * plan.requestMs + plan.shutdownMs + plan.reapMs;
  if (nights > 0 && serviceMs >= minutes * 60_000) {
    throw new Error(`Cluster draw permits ${(serviceMs / 60_000).toFixed(2)} min for ${nights} dates against a `
      + `${minutes} min planning job that also needs setup. Reduce the date limit or price a larger planning bound.`);
  }
}
