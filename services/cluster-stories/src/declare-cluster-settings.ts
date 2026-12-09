/** Which committed limits and recipe govern one cluster listener? */
import { DrawKnobs } from "@idhazh/common-contracts/story-draw/contract";
import { z } from "zod";
import { PresetFileSchema } from "../../text-encoder/src/declare-encoder-contracts";
import { CLUSTER_VERSION, HEALTH_PATH, SCHEMA_PATH } from "./declare-cluster-paths";

const positive = z.int().positive();
const unit = z.number().min(0).max(1);
const configurationStamp = {
  version: z.literal("2026-12-08"),
  changelog: z.array(z.strictObject({
    version: z.enum(["2026-12-08", "2026-12-06"]), change: z.string().min(1),
  })).min(1).max(5),
};

const Policy = z.strictObject({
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
}).refine(policy =>
  1 - policy.cosine_weight <= 1e-9
  && policy.relax_member_min <= policy.guard_member_min
  && policy.guard_member_min <= policy.match_member_median_min
  && policy.match_member_median_min <= policy.floor_min
  && policy.floor_min <= policy.veto_full_ceiling
  && policy.veto_title_below <= policy.match_title_centroid_min
  && policy.guard_title_pair_min <= policy.match_title_centroid_min);

export const Recipe = z.strictObject({
  ...configurationStamp,
  representation: z.literal("headline-summary"),
  vector_format: z.literal("float"),
  encoder_preset_file: PresetFileSchema,
  policy: Policy,
  group_identical_titles: z.boolean(),
  window_hours: z.number().positive(),
  inactivity_hours: z.number().positive(),
  time_weight: z.number().min(0).max(0),
  draw: DrawKnobs,
  histogram_bins: positive,
}).refine(recipe => recipe.inactivity_hours <= recipe.window_hours);
export type Recipe = z.infer<typeof Recipe>;

export const Settings = z.strictObject({
  ...configurationStamp,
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
  startup_timeout_ms: positive, force_shutdown_timeout_ms: positive, request_timeout_ms: positive,
  probe_interval_ms: positive, lease_bytes: positive.min(16),
});
export type Settings = z.infer<typeof Settings>;
