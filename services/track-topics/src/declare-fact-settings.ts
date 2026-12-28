/** What may config/topic-story-facts.json declare? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

const VERSION = "2026-12-28" as const;
export const FACT_SETTINGS_FILE = "config/topic-story-facts.json";

const positive = z.int().positive();

export const TopicFactSettingsSchema = z.strictObject({
  version: z.literal(VERSION),
  changelog: z.array(z.strictObject({ version: z.iso.date(), change: z.string().min(1) })).min(1).max(5),
  /** Workflow files whose main-branch runs upload story facts; none turns the facts off. */
  workflows: z.array(z.string().regex(/^[A-Za-z0-9._-]+\.ya?ml$/)).max(5),
  /** How long the digest workflows keep a facts artifact. */
  retention_days: positive.max(90),
  /** How far before the loaded snapshot a run looks, which covers a run whose artifacts it did not reach. */
  overlap_hours: z.int().nonnegative(),
  /** Read at most this many artifacts a run, newest first. */
  max_artifacts: positive.max(1000),
  max_file_bytes: positive,
  gh_timeout_seconds: positive,
  /** spaCy labels whose mentions can be names. */
  name_labels: z.array(z.string().regex(/^[A-Z_]{1,64}$/)).min(1),
  /** A longer mention is not a name: it joins nothing and the public snapshot keeps none of it. */
  name_words: positive.max(12),
  /** A mention names the story only when one of these fields of the main action holds it. */
  name_fields: z.array(z.enum(["who", "whom", "where"])).min(1),
}).refine(value => value.changelog[0]?.version === value.version, "The first changelog entry names this version");
export type TopicFactSettings = z.infer<typeof TopicFactSettingsSchema>;

/** Which facts names a story joins events by. */
export type StoryNameRule = Pick<TopicFactSettings, "name_labels" | "name_words" | "name_fields">;

export async function loadTopicFactSettings(root: string): Promise<TopicFactSettings> {
  return TopicFactSettingsSchema.parse(JSON.parse(await readFile(join(root, FACT_SETTINGS_FILE), "utf8")));
}
