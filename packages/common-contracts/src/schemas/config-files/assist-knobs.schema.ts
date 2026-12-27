/** Which on-device search knobs may an `assist` block of either config file declare? */
import { z } from "zod";
import { CommitShaSchema } from "../primitives";

/** What the page reads; config/appearance.json writes these. */
export const SurfaceAssistKnobs = {
  similarity_floor: z.number().min(0).max(1),
  result_limit: z.int().min(1),
  search_months: z.int().min(1).max(12),
  archive_search_months: z.union([z.literal(-1), z.int().min(1)]),
  search_min_days: z.int().min(1).max(366),
};

/** What the pipeline and the site build read; only config/idhazh.json writes these. */
export const PipelineAssistKnobs = {
  max_tokens: z.int().min(16).max(512),
  min_readable_letter_share: z.number().min(0).max(1),
  model_base_url: z.string().regex(/^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?:\/[A-Za-z0-9._-]+)*$/),
  model_cdn_origins: z.array(z.string()),
  model_revision: CommitShaSchema,
  model_digests: z.record(z.string(), z.string()),
  model_fetch_deadline_ms: z.int().min(1000).max(600_000),
};
