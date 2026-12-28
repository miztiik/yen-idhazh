/** What of a story's facts may the public snapshot keep? */
import { StoryFactsSchema, StoryEntitySchema, type StoryEntity, type StoryFacts } from "@idhazh/common-contracts";
import { z } from "zod";
import { normalizeName, within } from "./compare-written-names";
import type { StoryNameRule } from "./declare-fact-settings";

const MAX_NAME_CHARS = 120;
const Name = z.string().min(1).max(MAX_NAME_CHARS);
// A verb's base form, with at most two particles, as in "set up".
const Lemma = z.string().regex(/^\p{L}[\p{L}'-]{0,63}(?: \p{L}[\p{L}'-]{0,15}){0,2}$/u);
const Fingerprint = z.strictObject({
  recipe: z.string().regex(/^[a-z0-9-]{1,64}$/),
  signature: z.array(z.int().nonnegative()).min(1),
});
const { shape } = StoryFactsSchema;

/** Release assets are public, so no field holds more than an entity name, a verb's base form, a date or a hash. */
export const KeptStoryFactsSchema = z.strictObject({
  version: shape.version,
  story_key: shape.story_key,
  entities: z.array(z.strictObject({ text: Name, label: StoryEntitySchema.shape.label })),
  /** The entity names inside the main action's actors, objects and places, never their phrases. */
  who: z.array(Name),
  did: Lemma.nullable(),
  whom: z.array(Name),
  where: z.array(Name),
  when_from: shape.when_from,
  when_to: shape.when_to,
  when_precision: shape.when_precision,
  negated: shape.negated,
  planned: shape.planned,
  text_fingerprint: Fingerprint.nullable(),
  fingerprint_complete: shape.fingerprint_complete,
});
export type KeptStoryFacts = z.infer<typeof KeptStoryFactsSchema>;

/** The facts' entities that are names: a name label, and no longer than a name. */
export function nameEntities(
  facts: Pick<StoryFacts, "entities">, rule: Pick<StoryNameRule, "name_labels" | "name_words">,
): StoryEntity[] {
  return facts.entities.filter(entity => rule.name_labels.includes(entity.label)
    && entity.text.length <= MAX_NAME_CHARS && entity.text.trim().split(/\s+/u).length <= rule.name_words
    && normalizeName(entity.text) !== "");
}

/** Built field by field, so a field the facts gain is not published until someone adds it here. */
export function keepStoryFacts(facts: StoryFacts, rule: StoryNameRule): KeptStoryFacts {
  const entities = nameEntities(facts, rule);
  // An action's phrase can carry a whole clause, so only the entity names inside it are kept.
  const namedIn = (phrases: readonly string[]) => {
    const spans = phrases.map(normalizeName);
    return [...new Set(entities.filter(entity => spans.some(span => within(normalizeName(entity.text), span)))
      .map(entity => entity.text))];
  };
  const fingerprint = Fingerprint.safeParse(facts.text_fingerprint).data ?? null;
  return KeptStoryFactsSchema.parse({
    version: facts.version, story_key: facts.story_key, entities,
    who: namedIn(facts.who), did: Lemma.safeParse(facts.did).data ?? null, whom: namedIn(facts.whom),
    where: namedIn(facts.where), when_from: facts.when_from, when_to: facts.when_to,
    when_precision: facts.when_precision, negated: facts.negated, planned: facts.planned,
    text_fingerprint: fingerprint, fingerprint_complete: fingerprint !== null && facts.fingerprint_complete,
  });
}
