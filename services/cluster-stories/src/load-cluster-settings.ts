/** Load the committed recipe and reproduce its existing normalized identity. */
import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { pythonFloat } from "@idhazh/common-contracts/python-float";
import { BUCKETS } from "@idhazh/common-contracts/story-draw/contract";
import { z } from "zod";
import type { RecipeIdentity } from "./declare-cluster-contracts";
import { Recipe, Settings } from "./declare-cluster-settings";
import type { EncoderIdentity } from "./declare-encoder-client-contracts";

export const SETTINGS_FILE = "config/cluster-stories/settings.json";
const json = JSON as JSON & { rawJSON(value: string): unknown };

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await readFile(path)));
}

export async function resolveClusterConfig(root: string, path: string) {
  const config = await realpath(resolve(root, "config"));
  const file = await realpath(resolve(root, path));
  const below = relative(config, file);
  if (!below || isAbsolute(below) || below.split(sep).includes("..")) {
    throw new Error("Selected file must remain inside committed configuration");
  }
  return file;
}

export async function loadClusterSettings(file: string) {
  return Settings.parse(await readJson(file));
}

export async function loadClusterRecipe(root: string, settings: Settings) {
  return Recipe.parse(await readJson(await resolveClusterConfig(root, settings.recipe_file)));
}

function normalizedFloat(value: number) {
  // Pydantic's float serializer differs from Python repr at exponent -5
  // and writes short scientific exponents without a plus or leading zeros.
  const text = pythonFloat(value);
  const [significand, exponent] = text.split("e");
  if (exponent === undefined) return json.rawJSON(text);
  const power = Number(exponent);
  if (power !== -5) return json.rawJSON(`${significand}e${power}`);
  const sign = value < 0 ? "-" : "";
  return json.rawJSON(`${sign}0.0000${significand!.replace(/[.-]/g, "")}`);
}

export function identifyClusterRecipe(recipe: Recipe) {
  const { draw, policy } = recipe;
  const normalized = JSON.stringify({
    version: recipe.version,
    changelog: recipe.changelog,
    representation: recipe.representation,
    vector_format: recipe.vector_format,
    encoder_preset_file: recipe.encoder_preset_file,
    policy: {
      cosine_weight: normalizedFloat(policy.cosine_weight),
      floor_min: normalizedFloat(policy.floor_min),
      match_member_median_min: normalizedFloat(policy.match_member_median_min),
      guard_member_min: normalizedFloat(policy.guard_member_min),
      use_title_vectors: policy.use_title_vectors,
      veto_title_below: normalizedFloat(policy.veto_title_below),
      veto_full_ceiling: normalizedFloat(policy.veto_full_ceiling),
      match_title_centroid_min: normalizedFloat(policy.match_title_centroid_min),
      guard_title_pair_min: normalizedFloat(policy.guard_title_pair_min),
      relax_member_min: normalizedFloat(policy.relax_member_min),
      hubness_k: policy.hubness_k,
      hubness_weight: normalizedFloat(policy.hubness_weight),
      anchor_override_ceiling: normalizedFloat(policy.anchor_override_ceiling),
      uncorroborated_merge_ceiling: normalizedFloat(policy.uncorroborated_merge_ceiling),
      same_outlet_floor_delta: normalizedFloat(policy.same_outlet_floor_delta),
      min_all_pairs_cosine: normalizedFloat(policy.min_all_pairs_cosine),
      relax_all_pairs_cosine: normalizedFloat(policy.relax_all_pairs_cosine),
      min_all_title_pairs_cosine: normalizedFloat(policy.min_all_title_pairs_cosine),
      demoted_anchor_article_kinds: [...policy.demoted_anchor_article_kinds],
      demoted_anchor_source_kinds: [...policy.demoted_anchor_source_kinds],
      demoted_anchor_source_patterns: [...policy.demoted_anchor_source_patterns],
      demoted_anchor_title_prefixes: [...policy.demoted_anchor_title_prefixes],
      anchor_centrality_floor_delta: normalizedFloat(policy.anchor_centrality_floor_delta),
      anchor_opinion_penalty: normalizedFloat(policy.anchor_opinion_penalty),
    },
    group_identical_titles: recipe.group_identical_titles,
    allow_undated_same_day: recipe.allow_undated_same_day,
    window_hours: normalizedFloat(recipe.window_hours),
    inactivity_hours: normalizedFloat(recipe.inactivity_hours),
    time_weight: normalizedFloat(recipe.time_weight),
    draw_near_floor_min: normalizedFloat(recipe.draw_near_floor_min),
    draw: {
      pair_budget: draw.pair_budget,
      slice_width: normalizedFloat(draw.slice_width),
      thin_band_half_width: normalizedFloat(draw.thin_band_half_width),
      coarse_slice_width: normalizedFloat(draw.coarse_slice_width),
      bucket_weights: Object.fromEntries(BUCKETS.map(bucket => [bucket, draw.bucket_weights[bucket]])),
      ...(draw.lower_slice_edge_ratio === null ? {} : { lower_slice_edge_ratio: normalizedFloat(draw.lower_slice_edge_ratio) }),
      ...(draw.upper_slice_edge_ratio === null ? {} : { upper_slice_edge_ratio: normalizedFloat(draw.upper_slice_edge_ratio) }),
      slice_overflow_factor: normalizedFloat(draw.slice_overflow_factor),
      min_pairs_per_slice: draw.min_pairs_per_slice,
      thresholds_lookback_days: draw.thresholds_lookback_days,
    },
    histogram_bins: recipe.histogram_bins,
  });
  return createHash("sha256").update(normalized).digest("hex");
}

// Only the encoder fields that change a vector; runtime floors, threads and the changelog do not.
const ScoringEncoder = z.object({
  model_id: z.string(), revision: z.string(), runtime: z.string(), prefix: z.string(),
  dimensions: z.int(), max_tokens: z.int(), assets: z.array(z.object({ sha256: z.string() })),
});

/** Name only what scores a pair or admits it, so a merge rule, draw or setup edit keeps the judge's evidence. */
export function identifyClusterScore(recipe: Recipe, encoderPreset: unknown) {
  const { assets, ...encoder } = ScoringEncoder.parse(encoderPreset);
  return createHash("sha256").update(JSON.stringify({
    representation: recipe.representation, vector_format: recipe.vector_format,
    group_identical_titles: recipe.group_identical_titles, cosine_weight: recipe.policy.cosine_weight,
    window_hours: recipe.window_hours, allow_undated_same_day: recipe.allow_undated_same_day,
    ...encoder, assets: assets.map(asset => asset.sha256).sort(),
  })).digest("hex");
}

export async function readRecipeIdentity(root: string, recipe: Recipe, encoder: EncoderIdentity): Promise<RecipeIdentity> {
  const preset = await readJson(await resolveClusterConfig(root, recipe.encoder_preset_file));
  return { recipe_sha256: identifyClusterRecipe(recipe), score_sha256: identifyClusterScore(recipe, preset), encoder };
}

export async function readClusterRecipeIdentity(root: string, settingsFile: string) {
  return identifyClusterRecipe(await loadClusterRecipe(root, await loadClusterSettings(settingsFile)));
}
