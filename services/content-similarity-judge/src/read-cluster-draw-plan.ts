/** Read only the committed paths and limits needed to supervise the Council draw. */
import { join, resolve } from "node:path";
import { measureBytes, readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { z } from "zod";
import { EncoderPresetFile, HEALTH_PATH } from "./declare-cluster-draw";
import { decodeUtf8 } from "./read-similarity-config";
import { DrawKnobs } from "./read-similarity-preparation-settings";
import { ClusterDrawIntegrityError } from "./declare-cluster-draw-failure";

const Positive = z.int().positive();
const Lifetime = z.object({
  startup_timeout_ms: Positive, force_shutdown_timeout_ms: Positive,
  host: z.object({ shutdown_timeout_ms: Positive }),
});
const Cluster = Lifetime.extend({
  recipe_file: z.string().regex(/^config\/cluster-stories\/presets\/[a-z0-9-]+\.json$/),
  max_articles: Positive, max_pairs: Positive, max_response_bytes: Positive, request_timeout_ms: Positive,
  probe_interval_ms: Positive, lease_bytes: Positive.min(16),
  host: Lifetime.shape.host.extend({
    health_path: z.literal(HEALTH_PATH),
    listener: z.object({ host: z.enum(["127.0.0.1", "::1"]), port: Positive.max(65535), max_body_bytes: Positive }),
  }),
});
const Recipe = z.object({
  draw: DrawKnobs, encoder_preset_file: EncoderPresetFile, window_hours: z.number().positive(),
  policy: z.object({ floor_min: z.number().min(0).max(1), cosine_weight: z.number().min(0).max(1) }),
});
const relative = (path: string) => path.slice("config/".length);
const read = async (root: string, path: string): Promise<unknown> => JSON.parse(decodeUtf8(await readCouncilFile(root, path)));
const readCluster = async (root: string) => Cluster.parse(await read(root, "cluster-stories/settings.json"));

export async function readClusterDrawKnobs(root: string) {
  const cluster = await readCluster(root);
  return Recipe.parse(await read(root, relative(cluster.recipe_file))).draw;
}

export async function readClusterDrawPlan(root: string, configRoot = join(root, "config")) {
  configRoot = resolve(configRoot);
  const cluster = await readCluster(configRoot);
  const [{ supervision }, recipeBytes] = await Promise.all([
    loadHonoSettings(root, "text-encoder"),
    readCouncilFile(configRoot, relative(cluster.recipe_file)),
  ]);
  const recipe = Recipe.parse(JSON.parse(decodeUtf8(recipeBytes)));
  const clusterShutdownMs = cluster.host.shutdown_timeout_ms + cluster.force_shutdown_timeout_ms;
  const encoderShutdownMs = supervision.shutdown_timeout_ms + supervision.forced_exit_timeout_ms;
  return {
    requestBytes: cluster.host.listener.max_body_bytes, responseBytes: cluster.max_response_bytes,
    maxArticles: cluster.max_articles, maxPairs: cluster.max_pairs, pairBudget: recipe.draw.pair_budget,
    presetFile: recipe.encoder_preset_file,
    recipeFile: cluster.recipe_file, configRoot,
    recipeBytesSha256: measureBytes(recipeBytes).sha256,
    windowHours: recipe.window_hours, mergeFloor: recipe.policy.floor_min, cosineWeight: recipe.policy.cosine_weight,
    origin: `http://${cluster.host.listener.host === "::1" ? "[::1]" : cluster.host.listener.host}:${cluster.host.listener.port}`,
    leaseBytes: cluster.lease_bytes, probeMs: cluster.probe_interval_ms,
    clusterStartupMs: cluster.startup_timeout_ms,
    clusterShutdownMs: cluster.host.shutdown_timeout_ms, clusterReapMs: cluster.force_shutdown_timeout_ms,
    startupMs: cluster.startup_timeout_ms + supervision.readiness_timeout_ms, requestMs: cluster.request_timeout_ms,
    shutdownMs: clusterShutdownMs + encoderShutdownMs, reapMs: supervision.forced_exit_timeout_ms,
  };
}
export type ClusterDrawPlan = Awaited<ReturnType<typeof readClusterDrawPlan>>;

export async function requireClusterRecipe(plan: ClusterDrawPlan) {
  const bytes = await readCouncilFile(plan.configRoot, relative(plan.recipeFile));
  if (measureBytes(bytes).sha256 !== plan.recipeBytesSha256) {
    throw new ClusterDrawIntegrityError("Council draw recipe changed after admission");
  }
}

export function requireClusterPlanningFit(plan: ClusterDrawPlan, nights: number, minutes: number) {
  const serviceMs = plan.startupMs + nights * plan.requestMs + plan.shutdownMs + plan.reapMs;
  if (nights > 0 && serviceMs >= minutes * 60_000) {
    throw new Error(`Cluster draw permits ${(serviceMs / 60_000).toFixed(2)} min for ${nights} dates against a `
      + `${minutes} min planning job that also needs setup. Reduce the date limit or price a larger planning bound.`);
  }
}
