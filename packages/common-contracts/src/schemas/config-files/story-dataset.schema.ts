/** Which sampling and review limits may config/story-dataset.json give the story dataset tools? */
import { z } from "zod";
import { Sha256Schema } from "../primitives";

export const STORY_DATASET_CHECK_VERSION = "2026-12-26";

const Count = z.int().min(1);
const Text = z.string().min(1);

export const StoryDatasetPolicySchema = z.strictObject({
  expected_articles: Count,
  expected_bytes: Count,
  expected_sha256: Sha256Schema,
  batch_size: Count,
  top_k: Count,
  block_size: Count.max(512),
  random_audit_fraction: z.number().min(0).max(1),
  representative_pair_probability: z.number().gt(0).max(1),
  seed: z.int(),
  development_fraction: z.number().gt(0).lt(1),
  metadata_neighbors: z.int().min(0),
  acceptance_status: z.literal("unapproved"),
  approved_semantics: z.array(Text),
  engineering_defaults_notice: Text,
  stages: z.array(Text),
  vector_files: z.record(z.string(), Text),
  encoding_threads: Count.optional(),
  encoding_batch_size: Count.optional(),
}).meta({
  version: STORY_DATASET_CHECK_VERSION,
  readCompatibility: "Holds the committed config/story-dataset.json.",
  changelog: [{ version: STORY_DATASET_CHECK_VERSION, change: "Declare the story dataset policy in TypeScript." }],
});
