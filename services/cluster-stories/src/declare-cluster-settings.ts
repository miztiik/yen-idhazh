/** Which committed limits and recipe govern one cluster listener? */
import { DrawKnobs } from "@idhazh/common-contracts/story-draw/contract";
import { z } from "zod";
import { PresetFileSchema } from "./declare-encoder-client-contracts";
import { CLUSTER_VERSION, HEALTH_PATH, SCHEMA_PATH } from "./declare-cluster-paths";

const positive = z.int().positive();
const count = z.int().nonnegative();
const unit = z.number().min(0).max(1);
const DEFAULT_DEMOTED_ANCHOR_ARTICLE_KINDS = Object.freeze(["opinion"]);
const DEFAULT_DEMOTED_ANCHOR_SOURCE_KINDS = Object.freeze(["commentary", "opinion"]);
const DEFAULT_DEMOTED_ANCHOR_SOURCE_PATTERNS = Object.freeze([
  "conversation-",
  "-opinion",
  "-opnion",
  "-viewpoints",
  "/opinion/",
  "/editorial/",
  "/commentisfree/",
  "/viewpoints/",
  "theconversation.com/",
]);
const DEFAULT_DEMOTED_ANCHOR_TITLE_PREFIXES = Object.freeze([
  "opinion:",
  "editorial:",
  "commentary:",
  "viewpoint:",
  "op-ed:",
  "column:",
  "letter:",
]);

const CURRENT_RECIPE_VERSION = "2026-12-29" as const;
// Recipes dated from here may not carry the retired verification block; older ones are migrated.
const VERIFICATION_RETIRED_VERSION = "2026-12-21";
const recipeStamp = {
  version: z.enum([CURRENT_RECIPE_VERSION, "2026-12-27", "2026-12-21", "2026-12-20", "2026-12-15", "2026-12-11"]),
  changelog: z.array(z.strictObject({
    version: z.enum([CURRENT_RECIPE_VERSION, "2026-12-27", "2026-12-21", "2026-12-20", "2026-12-15", "2026-12-11", "2026-12-08", "2026-12-06"]), change: z.string().min(1),
  })).min(1).max(5).refine(entries =>
    entries.every((entry, index) => index === 0 || entry.version < entries[index - 1]!.version)),
};
const settingsStamp = {
  version: z.literal("2026-12-11"),
  changelog: z.array(z.strictObject({
    version: z.enum(["2026-12-11", "2026-12-08", "2026-12-06"]), change: z.string().min(1),
  })).min(1).max(5).refine(entries =>
    entries[0]?.version === "2026-12-11" && entries.every((entry, index) =>
      index === 0 || entry.version < entries[index - 1]!.version)),
};

export const RecipePolicy = z.strictObject({
  cosine_weight: unit.default(1),
  floor_min: unit.default(0.94),
  match_member_median_min: unit.default(0.8),
  guard_member_min: unit.default(0.75),
  use_title_vectors: z.boolean().default(true),
  veto_title_below: unit.default(0.55),
  veto_full_ceiling: unit.default(0.96),
  match_title_centroid_min: unit.default(0.8),
  guard_title_pair_min: unit.default(0.65),
  relax_member_min: unit.default(0.7),
  hubness_k: positive.default(10),
  hubness_weight: unit.default(0.5),
  anchor_override_ceiling: unit.default(0.95),
  uncorroborated_merge_ceiling: unit.default(0.91),
  same_outlet_floor_delta: unit.default(0.04),
  min_all_pairs_cosine: unit.default(0.78),
  relax_all_pairs_cosine: unit.default(0.78),
  min_all_title_pairs_cosine: unit.default(0.58),
  demoted_anchor_article_kinds: z.array(z.string().min(1)).default([...DEFAULT_DEMOTED_ANCHOR_ARTICLE_KINDS]),
  demoted_anchor_source_kinds: z.array(z.string().min(1)).default([...DEFAULT_DEMOTED_ANCHOR_SOURCE_KINDS]),
  demoted_anchor_source_patterns: z.array(z.string().min(1)).default([...DEFAULT_DEMOTED_ANCHOR_SOURCE_PATTERNS]),
  demoted_anchor_title_prefixes: z.array(z.string().min(1)).default([...DEFAULT_DEMOTED_ANCHOR_TITLE_PREFIXES]),
  anchor_centrality_floor_delta: unit.default(0.025),
  anchor_opinion_penalty: z.number().finite().min(0).max(10).default(0.0364),
}).refine(policy =>
  1 - policy.cosine_weight <= 1e-9
  && policy.relax_member_min <= policy.guard_member_min
  && policy.guard_member_min <= policy.match_member_median_min
  && policy.match_member_median_min <= policy.floor_min
  && policy.floor_min <= policy.veto_full_ceiling
  && policy.veto_title_below <= policy.match_title_centroid_min
  && policy.guard_title_pair_min <= policy.match_title_centroid_min
  && policy.uncorroborated_merge_ceiling <= policy.anchor_override_ceiling);

const RecipeShape = z.strictObject({
  ...recipeStamp,
  representation: z.literal("headline-summary"),
  vector_format: z.literal("float"),
  encoder_preset_file: PresetFileSchema,
  policy: RecipePolicy,
  group_identical_titles: z.boolean(),
  allow_undated_same_day: z.boolean().default(true),
  window_hours: z.number().positive(),
  inactivity_hours: z.number().positive(),
  time_weight: z.number().min(0).max(0),
  draw_near_floor_min: unit.default(0.78),
  draw: DrawKnobs,
  histogram_bins: positive,
}).refine(recipe =>
  recipe.changelog[0]?.version === recipe.version
  && recipe.inactivity_hours <= recipe.window_hours);

function migrateLegacyRecipe(value: unknown): unknown {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
  const recipe = value as Record<string, unknown>;
  if (String(recipe.version) >= VERIFICATION_RETIRED_VERSION || !("verification" in recipe)) return value;
  const verification = recipe.verification;
  if (verification === null || typeof verification !== "object" || Array.isArray(verification)) return value;
  const candidateFloor = (verification as Record<string, unknown>).candidate_floor;
  if (typeof candidateFloor !== "number") return value;
  const migrated = { ...recipe };
  delete migrated.verification;
  migrated.draw_near_floor_min = candidateFloor;
  return migrated;
}

export const Recipe = z.preprocess(migrateLegacyRecipe, RecipeShape);
export type Recipe = z.infer<typeof Recipe>;

export const Settings = z.strictObject({
  ...settingsStamp,
  host: z.strictObject({
    title: z.string().min(1), schema_version: z.literal(CLUSTER_VERSION),
    health_path: z.literal(HEALTH_PATH), schema_path: z.literal(SCHEMA_PATH),
    listener: z.strictObject({
      host: z.enum(["127.0.0.1", "::1"]), port: positive.max(65535), max_body_bytes: positive,
      body_read_timeout_ms: positive,
    }),
    shutdown_timeout_ms: positive,
    propagate_trace_context: z.literal(true),
  }),
  recipe_file: z.string().regex(/^config\/cluster-stories\/presets\/[a-z0-9-]+\.json$/),
  max_articles: positive, max_pairs: positive, max_article_chars: positive, max_work_texts: positive,
  max_response_bytes: positive, max_active_keys: positive, max_lifecycle_entries: positive,
  max_vector_cache_entries: count,
  startup_timeout_ms: positive, force_shutdown_timeout_ms: positive, request_timeout_ms: positive,
  probe_interval_ms: positive, lease_bytes: positive.min(16),
});
export type Settings = z.infer<typeof Settings>;
