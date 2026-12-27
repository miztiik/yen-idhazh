/** What can a reference-set operation be asked to do, from the command line or over the API? */
import { z } from "zod";
import { DateStampSchema, SlugSchema } from "@idhazh/common-contracts";
import { boundedText, ReferenceSplitSchema } from "./declare-reference-rows";

export const UtcDaySchema = DateStampSchema.refine(day => {
  const instant = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 10) === day;
}, "a UTC day is a real date spelled YYYY-MM-DD");

/** The caller chooses how a path may be spelled: the command takes any, the API only paths under the checkout. */
export function declareReferenceCommand(path: z.ZodType<string>) {
  const dataset_dir = path.default("corpus/reference-dataset-1");
  const work_dir = path.default("backend/var/reference-dataset-1");
  const config_dir = path.default("config");
  const local_config = path.default("corpus/reference-dataset-2/config.json");
  const run = { local_config, run_id: SlugSchema };
  const count = (value: number) => z.int().nonnegative().default(value);
  return z.discriminatedUnion("verb", [
    z.strictObject({
      verb: z.literal("plan"), days: z.array(UtcDaySchema).min(1), dataset_dir, work_dir,
      digest_dir: path.default("frontend/public/digest"), config_dir,
    }),
    z.strictObject({
      verb: z.literal("split"), extractor: boundedText(1, 64), fetched_on: UtcDaySchema.nullable().default(null),
      dataset_dir, work_dir, config_dir,
    }),
    z.strictObject({ verb: z.literal("verify"), dataset_dir, config_dir }),
    z.strictObject({ verb: z.literal("import-urls"), local_config }),
    z.strictObject({ verb: z.literal("export-urls"), ...run }),
    z.strictObject({ verb: z.literal("verify-urls"), ...run }),
    z.strictObject({ verb: z.literal("clean-urls"), ...run, clean_id: SlugSchema }),
    z.strictObject({
      verb: z.literal("select-urls"), ...run, selection_id: SlugSchema, clean_id: SlugSchema.nullable().default(null),
    }),
    z.strictObject({
      verb: z.literal("scan"), extraction: path,
      words_min: count(120), short_line_words: count(5), link_dump_ratio: z.number().default(0.6),
      promo_hits: count(2), sentence_words_min: count(8), fragment_ratio_min: z.number().default(0.35),
      near_duplicate_jaccard: z.number().default(0.7), examples: count(3),
    }),
    z.strictObject({
      verb: z.literal("plan-labels"), root: path.default("."), offset: count(0), size: count(25),
      split: ReferenceSplitSchema.nullable().default(null),
    }),
    z.strictObject({ verb: z.literal("apply-labels"), root: path.default("."), source: path }),
    z.strictObject({
      verb: z.literal("retire-rows"), root: path.default("."), source: path,
      on: UtcDaySchema.default(() => new Date().toISOString().slice(0, 10)),
    }),
    z.strictObject({ verb: z.literal("label-status"), root: path.default(".") }),
  ]);
}

export type ReferenceCommand = z.infer<ReturnType<typeof declareReferenceCommand>>;
export type ReferenceCommandInput = z.input<ReturnType<typeof declareReferenceCommand>>;
