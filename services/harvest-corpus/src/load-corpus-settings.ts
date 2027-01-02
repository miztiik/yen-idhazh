/** Which operator-owned settings govern one corpus harvest? */
import { constants } from "node:buffer";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { PositiveCountSchema } from "@idhazh/common-contracts";
import { CORPUS_DATASET_ROOT_PATTERN, CORPUS_SETTINGS_PATH } from "@idhazh/common-contracts/corpus-layout";

export { CORPUS_SETTINGS_PATH };
export const CORPUS_SETTINGS_VERSION = "2027-01-02" as const;
const REPOSITORY_ROOT = new URL("../../../", import.meta.url);
const BytesSchema = PositiveCountSchema.max(constants.MAX_LENGTH - 1);
const TimeoutSchema = PositiveCountSchema.max(2 ** 31 - 1);
export const CorpusSettingsSchema = z.strictObject({
  version: z.literal(CORPUS_SETTINGS_VERSION),
  dataset_root: z.string().regex(CORPUS_DATASET_ROOT_PATTERN),
  capacity_rows: PositiveCountSchema,
  max_items_per_run: PositiveCountSchema,
  /** The last source word count of a short article, then of a medium one; unset means no buckets. */
  length_band_words: z.tuple([PositiveCountSchema, PositiveCountSchema])
    .refine(([short, medium]) => short < medium, "The short edge must be below the medium edge").optional(),
  /** Each of the three buckets keeps at least this share of capacity. */
  length_band_floor_share: z.number().min(0).max(1 / 3).default(0.2),
  max_request_bytes: BytesSchema,
  body_read_timeout_ms: TimeoutSchema,
  max_article_bytes: BytesSchema,
  max_input_bytes: BytesSchema,
  max_part_bytes: BytesSchema,
  max_snapshot_bytes: BytesSchema,
  operation_timeout_ms: TimeoutSchema,
  logging: z.strictObject({
    level: z.enum(["DEBUG", "INFO", "WARNING", "ERROR"]),
    max_event_bytes: PositiveCountSchema.max(65536),
  }),
  rotation: z.strictObject({
    residence_days: z.number().positive().default(30),
    grace_days: z.number().nonnegative().default(7),
    headroom_rows: z.int().nonnegative().default(0),
    part_slots: z.int().min(1).max(256).default(32),
    min_substance_words: PositiveCountSchema.default(100),
    near_copy_share: z.number().gt(0).max(1).default(0.9),
    near_copy_probe_words: PositiveCountSchema.max(1024).default(120),
    near_copy_phrase_words: PositiveCountSchema.default(5),
  }).refine(value => value.near_copy_phrase_words <= value.near_copy_probe_words,
    "The copy probe must hold at least one phrase").prefault({}),
}).meta({
  version: CORPUS_SETTINGS_VERSION,
  readCompatibility: "Current checkout settings; old corpus and Parquet receipts stay readable.",
  changelog: [
    { version: CORPUS_SETTINGS_VERSION, change: "Add source-length bucket edges and a floor share.", why: "Longer articles crowded out short ones." },
    { version: "2026-12-30", change: "Replace monthly selection with rolling residence, headroom and named slots." },
    { version: "2026-12-08", change: "Declare the committed corpus directory and article selection controls." },
    { version: "2026-12-06", change: "Declare corpus harvest resource and logging bounds." },
  ],
});
export type CorpusSettings = z.infer<typeof CorpusSettingsSchema>;

export function corpusStorageLimits(settings: CorpusSettings) {
  return { slots: settings.rotation.part_slots, capacityRows: settings.capacity_rows,
    maxPartBytes: settings.max_part_bytes, maxTotalBytes: settings.max_snapshot_bytes };
}

export async function loadCorpusSettings(
  path: string = fileURLToPath(new URL(CORPUS_SETTINGS_PATH, REPOSITORY_ROOT)),
): Promise<CorpusSettings> {
  return CorpusSettingsSchema.parse(await Bun.file(path).json());
}
