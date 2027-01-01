/** What may config/idhazh.json declare? */
import { z } from "zod";
import { SummarizerReasoningSchema } from "../../declare-summarizer-reasoning";
import { LlamaModelsFileSchema } from "../llama-serving.schema";
import { SchemaVersionSchema } from "../primitives";
import { PipelineAssistKnobs, SurfaceAssistKnobs } from "./assist-knobs.schema";
import { ClassificationEncodingSchema } from "./classification-encoding.schema";
import {
  CONSOLE_RULE_DEFAULTS, ConsoleKnobs, checkArchiveWindow, checkConsoleKnobs,
} from "./console-knobs.schema";
import { AssembleKnobsSchema, LensWeightKnobsSchema, PlacementKnobsSchema } from "./placement-knobs.schema";
import { CollectKnobsSchema, ElementsKnobsSchema, ExtractKnobsSchema, RunKnobsSchema } from "./reading-knobs.schema";
import {
  LedgerKnobsSchema, LoggingKnobsSchema, ModelServerKnobsSchema, ObservabilityKnobsSchema, PageWeightKnobsSchema,
  RetentionKnobsSchema, TextAnalysisKnobsSchema,
} from "./service-knobs.schema";
import {
  EvaluationKnobsSchema, PromptFilesSchema, ReferenceDatasetKnobsSchema, SimilarityKnobsSchema, SummarizeKnobsSchema,
} from "./summarizing-knobs.schema";
import {
  PipelineUiKnobs, SurfaceUiKnobs, UI_RULE_DEFAULTS, checkLeadWeights, checkLeadingBlock,
} from "./ui-knobs.schema";
import { VisualKnobsSchema } from "./visual-knobs.schema";

export const APP_CONFIG_CHECK_VERSION = "2026-12-31";

/** A partial block reads each knob it leaves out as its default, so the rules hold the merged values. */
function withDefaults<Defaults extends object>(defaults: Defaults, block: object): Defaults {
  const named = Object.entries(block).filter(([, value]) => value !== undefined);
  return { ...defaults, ...Object.fromEntries(named) } as Defaults;
}

// `ui`, `console` and `assist` moved to config/appearance.json. This file keeps partial copies a reader
// falls back to, plus the knobs only the pipeline reads.
const LegacyUiSchema = z.strictObject({ ...z.strictObject(SurfaceUiKnobs).partial().shape, ...PipelineUiKnobs })
  .superRefine((ui, ctx) => {
    checkLeadingBlock(withDefaults(UI_RULE_DEFAULTS, ui), ctx);
    checkLeadWeights(ui, ctx);
  });
const LegacyConsoleSchema = z.strictObject(ConsoleKnobs).partial()
  .superRefine((console, ctx) => checkConsoleKnobs(withDefaults(CONSOLE_RULE_DEFAULTS, console), ctx));
const LegacyAssistSchema = z.strictObject({ ...SurfaceAssistKnobs, ...PipelineAssistKnobs }).partial();

export const AppConfigSchema = z.strictObject({
  version: SchemaVersionSchema,
  run: RunKnobsSchema,
  collect: CollectKnobsSchema,
  extract: ExtractKnobsSchema,
  elements: ElementsKnobsSchema,
  models_file: LlamaModelsFileSchema,
  summarizer_reasoning: SummarizerReasoningSchema.optional(),
  summarize: SummarizeKnobsSchema,
  prompt_files: PromptFilesSchema,
  evaluation: EvaluationKnobsSchema,
  retention: RetentionKnobsSchema,
  visuals: VisualKnobsSchema,
  assemble: AssembleKnobsSchema,
  placement: PlacementKnobsSchema,
  lens_weights: LensWeightKnobsSchema,
  similarity: SimilarityKnobsSchema,
  ui: LegacyUiSchema,
  assist: LegacyAssistSchema,
  classification_encoding: ClassificationEncodingSchema.nullable(),
  console: LegacyConsoleSchema,
  page_weight: PageWeightKnobsSchema,
  reference_dataset: ReferenceDatasetKnobsSchema,
  ledger: LedgerKnobsSchema,
  logging: LoggingKnobsSchema,
  model_server: ModelServerKnobsSchema,
  text_analysis: TextAnalysisKnobsSchema,
  observability: ObservabilityKnobsSchema,
}).superRefine((app, ctx) => {
  checkArchiveWindow(
    app.ui.archive_window_days ?? UI_RULE_DEFAULTS.archive_window_days,
    app.console.window_presets ?? CONSOLE_RULE_DEFAULTS.window_presets,
    ctx, ["ui", "archive_window_days"],
  );
}).meta({
  version: APP_CONFIG_CHECK_VERSION,
  readCompatibility: "Holds the committed config/idhazh.json; a retired key is refused rather than migrated.",
  changelog: [
    { version: APP_CONFIG_CHECK_VERSION, change: "Accept an optional ui.offline_isolate_pages copy.", why: "The surface knobs gained the isolation switch." },
    { version: "2026-12-28", change: "Accept an optional ui.story_board copy, and replace the lead score's rank, subject and multi-outlet weights with five part weights and lead_full_newsrooms.", why: "The surface knobs gained the story board, and a lead's score now runs from 0 to 1." },
    { version: "2026-12-27T15:40", change: "Remove the labelling knobs under evaluation.", why: "The human labelling tool that read them is gone." },
    { version: "2026-12-27", change: "Remove ledger.native_ledger_timeout_seconds.", why: "The Python ledger bridge it bounded is gone." },
    { version: "2026-12-26", change: "Declare every knob the committed file names." },
  ],
});

export type AppConfig = z.infer<typeof AppConfigSchema>;
