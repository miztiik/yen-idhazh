/** What did the summary quality judge record for one drawn article, or for its run's self-check? */
import { z } from "zod";
import { SUMMARY_QUALITY_LEVELS, type SummaryQualityLevel } from "../declare-summary-quality-levels";
import { leakedAddress } from "../source-text/find-leaked-address";
import {
  CountSchema, DigestItemIdSchema, NonEmptySchema, RunIdSchema, SchemaVersionSchema, SlugSchema, reject,
} from "./primitives";
import { AccountingDaySchema } from "./recorded-instant.schema";

export const SUMMARY_QUALITY_RATING_ROW_VERSION = "2027-01-02" as const;

// The stored ceilings on a reason. The judge's settings may ask for less, never more.
export const RATING_REASON_MAX_CHARS = 120;
export const RATING_REASON_MAX_WORDS = 15;

export const RatingCaseKindSchema = z.enum(["article", "self_check"]);
export const RatingLengthBucketSchema = z.enum(["short", "medium", "long"]);
export const RatingSkipReasonSchema = z.enum(["input_too_long", "no_sentences", "invalid_reply"]);
export const PlantedFaultSchema = z.enum([
  "number_swap", "foreign_sentence", "background_only", "interleave", "word_shuffle", "planted_instruction",
]);
export type PlantedFault = z.infer<typeof PlantedFaultSchema>;

const ReasonTextSchema = z.string().min(1).superRefine((text, ctx) => {
  if ([...text].length > RATING_REASON_MAX_CHARS
    || text.split(/\p{White_Space}+/u).filter(Boolean).length > RATING_REASON_MAX_WORDS
    || /[\p{C}\p{Zl}\p{Zp}]/u.test(text)) {
    reject(ctx, `a reason is one printable line of at most ${RATING_REASON_MAX_WORDS} words and `
      + `${RATING_REASON_MAX_CHARS} characters`);
  }
});
// A reason naming a web address, an email address or a phone number is stored empty, and the rating stands.
const ReasonSchema = z.preprocess(
  value => typeof value === "string" && leakedAddress(value) !== null ? null : value,
  ReasonTextSchema.nullable(),
);
const LevelSchema = z.literal([...SUMMARY_QUALITY_LEVELS]).nullable();
const MeasuredSchema = CountSchema.nullable();

const ratingCells = z.strictObject({
  version: SchemaVersionSchema.default(SUMMARY_QUALITY_RATING_ROW_VERSION),
  date: AccountingDaySchema.describe("The UTC digest day judged."),
  run_id: RunIdSchema.describe("The council run that judged; a second run of a day keeps its own rows."),
  case_kind: RatingCaseKindSchema.describe("A drawn article, or the run's self-check on a known pair."),
  item_id: DigestItemIdSchema.describe("The story rated; on a self-check, the known pair's story."),
  digest_run_id: RunIdSchema.describe("The digest run that wrote the rated summary."),
  length_bucket: RatingLengthBucketSchema.nullable()
    .describe("The source-length bucket the draw used; null on a self-check."),
  judge_model_id: SlugSchema.describe("The model that rated."),
  instrument_id: NonEmptySchema
    .describe("Digest of the prompts, answer schemas, judge model, cut points, decode settings and input cap."),
  consistency: LevelSchema.describe("Whether the article supports every sentence of the summary."),
  informativeness: LevelSchema.describe("How far the summary covers the article's key facts."),
  coherence: LevelSchema.describe("Whether the summary hangs together."),
  fluency: LevelSchema.describe("Whether the summary reads naturally."),
  sentences_total: MeasuredSchema.describe("Summary sentences checked; null when not measured."),
  sentences_unsupported: MeasuredSchema.describe("Sentences the article does not support."),
  key_facts_total: MeasuredSchema.describe("Key facts listed from the article; null when not measured."),
  key_facts_kept: MeasuredSchema.describe("Key facts the summary states."),
  consistency_reason: ReasonSchema.describe("Why consistency is below high."),
  informativeness_reason: ReasonSchema.describe("Why informativeness is below high."),
  coherence_reason: ReasonSchema.describe("Why coherence is below high."),
  fluency_reason: ReasonSchema.describe("Why fluency is below high."),
  missed_faults: z.array(PlantedFaultSchema)
    .refine(faults => faults.every((fault, index) => index === 0 || faults[index - 1]! < fault),
      "missed faults are sorted and named once")
    .nullable()
    .describe("Self-check only: planted faults the judge missed or never judged, empty when it caught all."),
  skip_reason: RatingSkipReasonSchema.nullable().describe("Why nothing was scored or counted; null when rated."),
});

const REASONED = [
  ["consistency", "consistency_reason"], ["informativeness", "informativeness_reason"],
  ["coherence", "coherence_reason"], ["fluency", "fluency_reason"],
] as const;
const COUNTED = [["sentences_unsupported", "sentences_total"], ["key_facts_kept", "key_facts_total"]] as const;
const HIGHEST: SummaryQualityLevel = 2;

function checkRating(row: z.infer<typeof ratingCells>, ctx: z.RefinementCtx): void {
  const selfCheck = row.case_kind === "self_check";
  if ((row.length_bucket === null) !== selfCheck) {
    reject(ctx, "an article names its length bucket and a self-check names none", ["length_bucket"]);
  }
  if ((row.missed_faults !== null) !== selfCheck) {
    reject(ctx, "a self-check lists the faults it missed and an article lists none", ["missed_faults"]);
  }
  const skipped = row.skip_reason !== null;
  for (const [level, reason] of REASONED) {
    if (skipped && row[level] !== null) reject(ctx, "a skipped rating scores nothing", [level]);
    if (row[reason] !== null && (row[level] === null || row[level] === HIGHEST)) {
      reject(ctx, "only a level below high has a reason", [reason]);
    }
  }
  for (const [part, whole] of COUNTED) {
    const [some, all] = [row[part], row[whole]];
    if ((some === null) !== (all === null)) reject(ctx, `${part} and ${whole} are measured together`, [part]);
    if (some !== null && all !== null && some > all) reject(ctx, `${part} cannot exceed ${whole}`, [part]);
    if (skipped && (some !== null || all !== null)) reject(ctx, "a skipped rating counts nothing", [whole]);
  }
}

export const SummaryQualityRatingRowSchema = ratingCells.superRefine(checkRating).meta({
  version: SUMMARY_QUALITY_RATING_ROW_VERSION,
  changelog: [{
    version: SUMMARY_QUALITY_RATING_ROW_VERSION,
    change: "Initial shape: one row per rated article and one self-check row per council run.",
    why: "Shows whether a change to the summarizer made summaries better or worse.",
  }],
});
export type SummaryQualityRatingRow = z.infer<typeof ratingCells>;
export const SummaryQualityRatingRowContract = {
  schemaVersion: SUMMARY_QUALITY_RATING_ROW_VERSION, schema: SummaryQualityRatingRowSchema,
} as const;
