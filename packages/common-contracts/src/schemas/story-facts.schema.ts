/** What facts does one digest story state, as one line of a shard's story-facts artifact? */
import { z } from "zod";
import { DateStampSchema } from "./date-stamp.schema";
import { CountSchema, DigestItemIdSchema, reject } from "./primitives";

export const STORY_FACTS_VERSION = "2026-12-27" as const;
/** The one file in each story-facts artifact, which a reader opens by name. */
export const STORY_FACTS_FILENAME = "story-facts.jsonl";
export const MAX_STORY_FACT_CHARS = 512;
export const MAX_STORY_FACT_SENTENCE_CHARS = 2000;

const FactTextSchema = z.string().min(1).max(MAX_STORY_FACT_CHARS);
export const StoryPeriodPrecisionSchema = z.enum(["day", "week", "month", "year"]);
export const StoryEntitySchema = z.strictObject({
  text: FactTextSchema,
  label: z.string().regex(/^[A-Za-z0-9_]{1,64}$/),
});
export const StoryFingerprintSchema = z.strictObject({
  recipe: z.string().min(1).max(64).describe("Signatures compare only when their recipes match."),
  signature: z.array(CountSchema).min(1),
});

export const StoryFactsSchema = z.strictObject({
  version: z.literal(STORY_FACTS_VERSION),
  story_key: DigestItemIdSchema.describe("The published item_id."),
  entities: z.array(StoryEntitySchema),
  who: z.array(FactTextSchema),
  did: FactTextSchema.nullable().describe("The main action's base form; null when no action was read."),
  whom: z.array(FactTextSchema),
  where: z.array(FactTextSchema),
  when_from: DateStampSchema.nullable().describe("First UTC day of the action's period."),
  when_to: DateStampSchema.nullable().describe("Last UTC day of the action's period."),
  when_precision: StoryPeriodPrecisionSchema.nullable(),
  negated: z.boolean().nullable(),
  planned: z.boolean().nullable(),
  evidence_sentence: z.string().min(1).max(MAX_STORY_FACT_SENTENCE_CHARS).nullable(),
  text_fingerprint: StoryFingerprintSchema.nullable(),
  fingerprint_complete: z.boolean().describe("False when extraction cut the text, so a match never removes a story."),
}).superRefine((value, ctx) => {
  const period = [value.when_from, value.when_to, value.when_precision];
  if (period.some(part => part === null) && period.some(part => part !== null)) {
    reject(ctx, "a period needs its first day, last day and precision together", ["when_from"]);
  }
  if (value.when_from !== null && value.when_to !== null && value.when_from > value.when_to) {
    reject(ctx, "a period cannot end before it starts", ["when_to"]);
  }
  const acted = value.did !== null;
  if ([value.negated, value.planned, value.evidence_sentence].some(part => (part !== null) !== acted)) {
    reject(ctx, "negated, planned and evidence are stated exactly when an action is", ["did"]);
  }
  if (!acted && (value.who.length > 0 || value.whom.length > 0 || value.where.length > 0 || value.when_from !== null)) {
    reject(ctx, "who, whom, where and when describe an action", ["did"]);
  }
  if (value.fingerprint_complete && value.text_fingerprint === null) {
    reject(ctx, "a complete fingerprint must exist", ["fingerprint_complete"]);
  }
}).meta({
  version: STORY_FACTS_VERSION,
  readCompatibility: "A later stamp keeps a reader for this one while its artifacts live.",
  changelog: [{
    version: STORY_FACTS_VERSION,
    change: "Declare the story facts each digest shard hands the topic job.",
    why: "The topic job reads names, who did what, when, where and a text fingerprint without calling spaCy again.",
  }],
});

export type StoryFacts = z.infer<typeof StoryFactsSchema>;
export type StoryEntity = z.infer<typeof StoryEntitySchema>;
export type StoryFingerprint = z.infer<typeof StoryFingerprintSchema>;
export type StoryPeriodPrecision = z.infer<typeof StoryPeriodPrecisionSchema>;
