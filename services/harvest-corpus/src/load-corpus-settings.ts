/** Which operator-owned settings govern one corpus harvest? */
import { constants } from "node:buffer";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { PositiveCountSchema } from "@idhazh/common-contracts";
import { CORPUS_DATASET_ROOT_PATTERN, CORPUS_SETTINGS_PATH } from "@idhazh/common-contracts/corpus-layout";

export { CORPUS_SETTINGS_PATH };
export const CORPUS_SETTINGS_VERSION = "2026-12-08" as const;
const REPOSITORY_ROOT = new URL("../../../", import.meta.url);
const BytesSchema = PositiveCountSchema.max(constants.MAX_LENGTH - 1);
const TimeoutSchema = PositiveCountSchema.max(2 ** 31 - 1);
const LengthBandSchema = z.enum(["short", "medium", "long"]);

const CorpusSelectionSchema = z.strictObject({
  max_per_publisher: PositiveCountSchema.default(1),
  length_spread_percent: z.int().min(1).max(99).default(50),
  length_order: z.tuple([LengthBandSchema, LengthBandSchema, LengthBandSchema, LengthBandSchema])
    .refine(order => new Set(order).size === LengthBandSchema.options.length, "Length order must include every band")
    .default(["medium", "short", "medium", "long"]),
});

export const CorpusSettingsSchema = z.strictObject({
  version: z.literal(CORPUS_SETTINGS_VERSION),
  dataset_root: z.string().regex(CORPUS_DATASET_ROOT_PATTERN),
  capacity_rows: PositiveCountSchema,
  monthly_refresh_percent: z.int().min(0).max(100),
  max_items_per_run: PositiveCountSchema,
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
  selection: CorpusSelectionSchema.prefault({}),
}).meta({
  version: CORPUS_SETTINGS_VERSION,
  readCompatibility: "current_only; missing selection settings use their declared defaults",
  changelog: [
    { version: CORPUS_SETTINGS_VERSION, change: "Declare the committed corpus directory and article selection controls." },
    { version: "2026-12-06", change: "Declare corpus harvest resource and logging bounds." },
  ],
});
export type CorpusSettings = z.infer<typeof CorpusSettingsSchema>;
export type CorpusSelectionSettings = CorpusSettings["selection"];

export async function loadCorpusSettings(
  path: string = fileURLToPath(new URL(CORPUS_SETTINGS_PATH, REPOSITORY_ROOT)),
): Promise<CorpusSettings> {
  return CorpusSettingsSchema.parse(await Bun.file(path).json());
}
