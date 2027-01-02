/** What may config/thinkle/settings.json declare? */
import { z } from "zod";
import { CountSchema, NonEmptySchema, PositiveCountSchema, SchemaVersionSchema, SlugSchema, reject } from "../primitives";

const UnitSchema = z.number().min(0).max(1);
const WeightSchema = z.number().positive();
const FieldSchema = z.enum(["title", "summary"]);
/** A whole word, or a word's start when it ends in "*". */
const WordSchema = z.string().regex(/^[a-z]+\*?$/);
const WordsSchema = z.array(WordSchema).min(1);
const ModelsFileSchema = z.string().regex(/^models\/[a-z0-9.-]+\.json$/);
const PromptFileSchema = z.string().regex(/^prompts\/thinkle\/[a-z0-9-]+\.txt$/);
const ColourSchema = z.string().regex(/^#[0-9a-f]{6}$/);

const factorBase = {
  name: SlugSchema, weight: WeightSchema,
  label: z.string().min(1).max(40).describe("The words the console shows for the factor."),
};

export const ThinkleFactorSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...factorBase, kind: z.literal("coverage"),
    full_at: PositiveCountSchema.describe("Other newsrooms that earn the full value."),
  }),
  z.strictObject({
    ...factorBase, kind: z.literal("words"), fields: z.array(FieldSchema).min(1),
    words: WordsSchema, full_at: PositiveCountSchema.describe("Different words that earn the full value."),
  }),
  z.strictObject({
    ...factorBase, kind: z.literal("choice"), field: z.enum(["sentiment", "article_kind"]),
    values: z.record(NonEmptySchema, UnitSchema), otherwise: UnitSchema,
  }),
  z.strictObject({
    ...factorBase, kind: z.literal("pattern"), fields: z.array(FieldSchema).min(1),
    pattern: NonEmptySchema.describe("A regular expression; a match earns the full value."),
  }),
]);
export type ThinkleFactor = z.infer<typeof ThinkleFactorSchema>;

const SamplingSchema = z.strictObject({
  top_p: UnitSchema, top_k: CountSchema, min_p: UnitSchema, repeat_penalty: z.number().positive(),
  presence_penalty: z.number().min(-2).max(2).optional(),
  xtc_probability: UnitSchema.optional(),
  dry_multiplier: z.number().nonnegative().optional(),
});

const CallSchema = z.strictObject({
  temperature: z.number().min(0).max(2),
  thinking_tokens: z.int().min(0).max(4096).describe("Reasoning budget; 0 turns reasoning off."),
  answer_tokens: PositiveCountSchema,
  sampling: SamplingSchema.partial().optional().describe("Overrides the shared sampling for this call."),
});

export const ThinkleSettingsSchema = z.strictObject({
  version: SchemaVersionSchema,
  changelog: z.array(z.strictObject({ version: SchemaVersionSchema, change: NonEmptySchema })).min(1),
  show_to_readers: z.boolean().describe("Lists the Thinkle page in the menu."),
  drawing: z.string().regex(/^[a-z0-9-]+\.(?:webp|png)$/).describe("The drawing under static/thinkle/ the page shows."),
  drawing_size: z.tuple([PositiveCountSchema, PositiveCountSchema])
    .describe("The drawing's width and height in pixels, so the page holds its space."),
  drawing_tones: z.strictObject({
    paper: z.array(ColourSchema).min(2).max(9).describe("The drawing's top edge, left to right."),
    balloon: ColourSchema,
    ink: ColourSchema,
  }).describe("The colours of the panel that carries the lines above the drawing."),
  icon_crop: z.tuple([CountSchema, CountSchema, PositiveCountSchema])
    .describe("The square of the drawing the menu icon shows: left, top and side in pixels."),
  speakers: z.tuple([NonEmptySchema, NonEmptySchema]).describe("Who says line a, and line b."),
  page: z.strictObject({
    title: NonEmptySchema, drawing_alt: NonEmptySchema, footer: NonEmptySchema,
    story_link: NonEmptySchema, older: NonEmptySchema, newer: NonEmptySchema, empty: NonEmptySchema,
  }),
  page_months: z.int().min(1).max(36).describe("Month files the page keeps."),
  time_limit_minutes: z.int().min(1).max(350),
  api: z.strictObject({
    hostname: z.enum(["127.0.0.1", "::1"]),
    port: z.int().min(1).max(65535),
    max_request_bytes: PositiveCountSchema,
    body_read_timeout_ms: PositiveCountSchema,
  }),
  prompts: z.strictObject({
    screen: PromptFileSchema, pick: PromptFileSchema, write: PromptFileSchema,
    judge: PromptFileSchema, score: PromptFileSchema,
  }),
  rewrite_note: NonEmptySchema.describe("Told to the writer, with the names, when a draft named real things."),
  pick_by: z.enum(["model", "code"]),
  screen: z.strictObject({
    batch: z.int().min(2).max(100).describe("Headlines the model reads at once."),
    keep: PositiveCountSchema.describe("Most a batch may keep."),
    minutes: z.number().positive().describe("After this long, no new batch starts."),
  }).describe("How the model screens the whole day before it picks."),
  picks: z.int().min(1).max(5),
  items_for_model: z.int().min(1).max(100).describe("Most offers the pick reads."),
  pick_story_words: CountSchema.describe("Words of each story the pick reads, after its headline; 0 reads none."),
  also_headlines: z.int().min(0).max(5).describe("Other headlines a hot event item carries."),
  title_words: PositiveCountSchema.describe("Words of a headline the screen and the pick read."),
  story_chars: PositiveCountSchema.describe("Summary characters kept on each offer for the pick and the fit judge."),
  summary_chars_read: PositiveCountSchema.describe("Summary characters the exclusions and factors read."),
  repeat_days: z.int().min(0).max(60),
  repeat_overlap: UnitSchema.describe("Headline word overlap that counts as a repeat."),
  diversity: z.strictObject({ shared_words: PositiveCountSchema, min_word_letters: PositiveCountSchema }),
  exclusions: z.strictObject({
    bands: z.array(z.enum(["low", "medium", "high"])),
    min_summary_chars: CountSchema,
    words: z.array(z.strictObject({ name: SlugSchema, fields: z.array(FieldSchema).min(1), words: WordsSchema })),
  }),
  factors: z.array(ThinkleFactorSchema).min(1),
  composite_weights: z.strictObject({ funny: UnitSchema, bite: UnitSchema, clarity: UnitSchema, fit: UnitSchema }),
  models_file: ModelsFileSchema.describe("The preset that picks, writes and judges: a run serves one model."),
  calls: z.strictObject({ screen: CallSchema, pick: CallSchema, write: CallSchema, judge: CallSchema, score: CallSchema }),
  thinking_budget_message: NonEmptySchema.describe("Told to the model when its reasoning budget runs out."),
  sampling: SamplingSchema,
  limits: z.strictObject({
    title: PositiveCountSchema, a: PositiveCountSchema, b: PositiveCountSchema, reason: z.int().min(1).max(200),
  }),
  known_answers: z.array(z.strictObject({
    title: NonEmptySchema, a: NonEmptySchema, b: NonEmptySchema, names_real_thing: z.boolean(),
  })).min(1).describe("Exchanges the judge must answer correctly before it judges the run."),
}).superRefine((value, ctx) => {
  const names = value.factors.map(factor => factor.name);
  if (new Set(names).size !== names.length) reject(ctx, "each factor is named once", ["factors"]);
  const weights = Object.values(value.composite_weights).reduce((sum, weight) => sum + weight, 0);
  if (Math.abs(weights - 1) > 1e-9) reject(ctx, "the composite weights add up to 1", ["composite_weights"]);
});
export type ThinkleSettings = z.infer<typeof ThinkleSettingsSchema>;
