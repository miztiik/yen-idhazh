/** What story-facts line does a test state about one story? */
import { STORY_FACTS_VERSION, StoryFactsSchema, type StoryFacts } from "@idhazh/common-contracts";

export function storyFacts(
  story_key: string, who: readonly string[] = [], names: readonly string[] = [], day: string | null = null,
): StoryFacts {
  return StoryFactsSchema.parse({
    version: STORY_FACTS_VERSION, story_key, entities: names.map(text => ({ text, label: "PERSON" })),
    who: [...who], did: "say", whom: [], where: [], when_from: day, when_to: day,
    when_precision: day === null ? null : "day", negated: false, planned: false, evidence_sentence: "It was said.",
    text_fingerprint: null, fingerprint_complete: false,
  });
}
