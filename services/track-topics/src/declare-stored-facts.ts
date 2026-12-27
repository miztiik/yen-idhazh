/** Which story facts may the topic state keep, given that its release assets are public? */
import { StoryFactsSchema, type StoryFacts } from "@idhazh/common-contracts";
import { z } from "zod";

export const STORED_STORY_FACTS_VERSION = "2026-12-27" as const;

// The evidence sentence quotes the article, so it stays out; the rest are names, dates and a hash signature.
const { evidence_sentence: _quoted, ...kept } = StoryFactsSchema.shape;

export const StoredStoryFactsSchema = z.strictObject(kept).meta({
  version: STORED_STORY_FACTS_VERSION,
  readCompatibility: "current_only; a later shape change ships a reader or a re-embed for stored weeks",
  changelog: [{
    version: STORED_STORY_FACTS_VERSION,
    change: "Keep each story's facts in the vector store without the quoted evidence sentence.",
  }],
});
export type StoredStoryFacts = z.infer<typeof StoredStoryFactsSchema>;

export function keepStoredFacts(facts: StoryFacts | StoredStoryFacts): StoredStoryFacts {
  const { evidence_sentence: _dropped, ...rest } = facts as StoryFacts;
  return StoredStoryFactsSchema.parse(rest);
}
