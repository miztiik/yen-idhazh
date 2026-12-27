/** Which settings and dependency rules shape the story facts a digest shard reads? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

const words = (...defaults: string[]) => z.array(z.string().min(1)).default(defaults);

export const StoryFactsSettingsSchema = z.strictObject({
  version: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  lead_sentences: z.int().positive().default(5),
  // The parse is a second request after every article has its evidence; it may not run longer than this.
  parse_timeout_seconds: z.number().positive().finite().default(10),
  fingerprint: z.strictObject({
    shingle_words: z.int().min(1).max(20).default(5),
    hashes: z.int().min(16).max(512).default(128),
    seed: z.int().nonnegative().default(1),
  }).prefault({}),
  speech_verbs: words("say", "tell", "add", "state", "claim", "note"),
  stative_verbs: words("be", "have", "seem", "remain"),
  plan_verbs: words("plan", "aim", "intend", "expect", "propose", "consider", "mull", "seek", "want", "hope"),
  plan_words: words(
    "set", "schedule", "agree", "prepare", "decide", "vow", "pledge", "promise", "weigh", "try", "attempt", "due",
    "likely", "about", "going",
  ),
  negating_verbs: words("fail", "refuse", "decline", "deny"),
  negating_words: words("no", "nobody", "nothing", "none", "neither"),
  future_modals: words("will", "would", "shall", "may", "might", "could"),
  // Before "have", only these still look ahead: "may have sold" reports a past guess, "will have sold" does not.
  perfect_future_modals: words("will", "shall"),
  self_naming_labels: words("ORG", "GPE"),
  // A date these words govern bounds a period rather than naming when the action happened.
  bounding_words: words("since", "until", "till", "before", "after"),
  // Facts are read from the article's prose: its markup and page furniture are dropped first.
  plain_text: z.strictObject({
    card_lines: z.int().nonnegative().default(10),
    furniture_words: z.int().nonnegative().default(4),
    caption_match_chars: z.int().positive().default(20),
    caption_max_stretch: z.number().min(1).default(2),
  }).prefault({}),
});

const RulesList = z.array(z.string().min(1)).min(1);
const RelationPolicySchema = z.object({
  action_pos: RulesList,
  actor_dependencies: RulesList,
  agent_dependency: z.string().min(1),
  agent_object_dependency: z.string().min(1),
  object_dependencies: RulesList,
  conjunction_dependency: z.string().min(1),
  time_entity_labels: RulesList,
  place_entity_labels: RulesList,
});
// The service owns these rules; facts read the same ones so a token-derived frame agrees with its relations.
const ServiceRulesSchema = z.looseObject({
  relation_rules: RelationPolicySchema.extend({
    language_overrides: z.record(z.string(), RelationPolicySchema.partial()).default({}),
  }),
});

export type StoryFactsSettings = z.infer<typeof StoryFactsSettingsSchema>;
export type RelationPolicy = z.infer<typeof RelationPolicySchema>;
export type StoryFactRules = StoryFactsSettings & { relation: RelationPolicy };

async function readJson(root: string, ...path: string[]): Promise<unknown> {
  return JSON.parse(await readFile(join(root, ...path), "utf8")) as unknown;
}

export async function readStoryFactRules(root: string, language: string): Promise<StoryFactRules> {
  const settings = StoryFactsSettingsSchema.parse(await readJson(root, "config", "story-facts.json"));
  const service = ServiceRulesSchema.parse(await readJson(root, "config", "text-analysis", "settings.json"));
  const { language_overrides: overrides, ...common } = service.relation_rules;
  return { ...settings, relation: RelationPolicySchema.parse({ ...common, ...overrides[language] }) };
}
