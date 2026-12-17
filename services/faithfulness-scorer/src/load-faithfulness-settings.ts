/** Which model sources, window geometry, and admission bounds govern faithfulness scoring? */
import { join } from "node:path";
import { z } from "zod";

export const FAITHFULNESS_SETTINGS_VERSION = "2026-12-17" as const;
export const LEGACY_FAITHFULNESS_SETTINGS_VERSION = "2026-12-16" as const;
export const DEFAULT_FAITHFULNESS_SETTINGS_PATH = "config/summary-evals/faithfulness-scorer.json";

const PositiveInt = z.int().positive();
const NonnegativeInt = z.int().nonnegative();

export const ModelRepositorySchema = z.string()
  .regex(/^[\w.-]+\/[\w.-]+$/)
  .refine(value => value.split("/").every(part => part !== "." && part !== ".."), {
    message: "Model repository segments must not traverse directories",
  });

export const LegacyExecutionSettingsSchema = z.strictObject({
  threads: PositiveInt,
  max_request_bytes: PositiveInt,
  request_timeout_ms: PositiveInt,
});

export const ExecutionSettingsSchema = z.strictObject({
  threads: PositiveInt,
  max_request_bytes: PositiveInt,
  body_read_timeout_ms: PositiveInt.default(5000),
  request_timeout_ms: PositiveInt,
});

export const QueueSettingsSchema = z.strictObject({
  capacity: PositiveInt,
  wait_timeout_ms: PositiveInt,
  retry_after_seconds: PositiveInt,
});

export const ScoringSettingsSchema = z.strictObject({
  chunk_words: PositiveInt,
  chunk_overlap_words: NonnegativeInt,
  max_windows_per_comparison: PositiveInt,
}).superRefine((value, ctx) => {
  if (value.chunk_overlap_words >= value.chunk_words) {
    ctx.addIssue({
      code: "custom",
      path: ["chunk_overlap_words"],
      message: "chunk_overlap_words must be smaller than chunk_words",
    });
  }
});

export const ResponseSettingsSchema = z.strictObject({
  hhem_full: z.boolean(),
  include_window_details: z.boolean(),
});

const SharedAssetFields = {
  checkpoint: ModelRepositorySchema,
  conversion: ModelRepositorySchema,
  foundation: ModelRepositorySchema,
  max_artifact_bytes: PositiveInt,
  max_tokenizer_bytes: PositiveInt,
  metadata_timeout_seconds: PositiveInt,
};

const DEFAULT_QUEUE = {
  capacity: 8,
  wait_timeout_ms: 60_000,
  retry_after_seconds: 2,
} as const;

const DEFAULT_SCORING = {
  chunk_words: 5000,
  chunk_overlap_words: 500,
  max_windows_per_comparison: 256,
} as const;

const DEFAULT_RESPONSE = {
  hhem_full: false,
  include_window_details: false,
} as const;

const Settings20261217Schema = z.strictObject({
  version: z.literal(FAITHFULNESS_SETTINGS_VERSION),
  ...SharedAssetFields,
  execution: ExecutionSettingsSchema,
  queue: QueueSettingsSchema.default(DEFAULT_QUEUE),
  scoring: ScoringSettingsSchema,
  response: ResponseSettingsSchema,
});

const Settings20261216Schema = z.strictObject({
  version: z.literal(LEGACY_FAITHFULNESS_SETTINGS_VERSION),
  ...SharedAssetFields,
  execution: LegacyExecutionSettingsSchema,
});

export const FaithfulnessSettingsSchema = z.discriminatedUnion("version", [
  Settings20261217Schema,
  Settings20261216Schema,
]).superRefine((value, ctx) => {
  const bodyReadTimeoutMs = value.version === FAITHFULNESS_SETTINGS_VERSION
    ? value.execution.body_read_timeout_ms
    : 5000;
  if (bodyReadTimeoutMs >= value.execution.request_timeout_ms) {
    ctx.addIssue({
      code: "custom",
      path: ["execution", "body_read_timeout_ms"],
      message: "body_read_timeout_ms must be smaller than request_timeout_ms",
    });
  }
}).meta({
  version: FAITHFULNESS_SETTINGS_VERSION,
  readCompatibility: "Read 2026-12-16 settings with default document windowing, response, queue, and body-read bounds.",
  changelog: [
    {
      version: FAITHFULNESS_SETTINGS_VERSION,
      change: "Add standalone document windowing, response, queue, and body-read bounds.",
    },
    {
      version: LEGACY_FAITHFULNESS_SETTINGS_VERSION,
      change: "Declare job-local faithfulness model sources and execution bounds.",
    },
  ],
});

export interface FaithfulnessSettings {
  version: typeof FAITHFULNESS_SETTINGS_VERSION | typeof LEGACY_FAITHFULNESS_SETTINGS_VERSION;
  checkpoint: string;
  conversion: string;
  foundation: string;
  max_artifact_bytes: number;
  max_tokenizer_bytes: number;
  metadata_timeout_seconds: number;
  execution: z.output<typeof ExecutionSettingsSchema>;
  queue: z.output<typeof QueueSettingsSchema>;
  scoring: z.output<typeof ScoringSettingsSchema>;
  response: z.output<typeof ResponseSettingsSchema>;
}

export function parseFaithfulnessSettings(input: unknown): FaithfulnessSettings {
  const parsed = FaithfulnessSettingsSchema.parse(input);
  if (parsed.version === FAITHFULNESS_SETTINGS_VERSION) return parsed;
  return {
    ...parsed,
    execution: {
      ...parsed.execution,
      body_read_timeout_ms: 5000,
    },
    queue: { ...DEFAULT_QUEUE },
    scoring: { ...DEFAULT_SCORING },
    response: { ...DEFAULT_RESPONSE },
  };
}

export async function loadFaithfulnessSettings(
  root: string,
  settingsPath = DEFAULT_FAITHFULNESS_SETTINGS_PATH,
): Promise<FaithfulnessSettings> {
  const raw = await Bun.file(join(root, settingsPath)).json();
  return parseFaithfulnessSettings(raw);
}
