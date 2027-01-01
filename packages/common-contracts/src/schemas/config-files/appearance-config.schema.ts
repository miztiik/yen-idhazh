/** What may config/appearance.json declare? */
import { z } from "zod";
import { SchemaVersionSchema, reject } from "../primitives";
import { SurfaceAssistKnobs } from "./assist-knobs.schema";
import { ChartSchema, IconsSchema, MotionSchema, StoryComparisonColoursSchema } from "./chart-style.schema";
import { CONFIDENCE_RAMP } from "./confidence-ramp";
import { ConsoleKnobs, checkArchiveWindow, checkConsoleKnobs } from "./console-knobs.schema";
import { ConsoleStyleSchema } from "./console-style.schema";
import { FrameSchema, ThemeSchema } from "./page-frame.schema";
import { ReaderPaletteSchema } from "./reader-palette.schema";
import { SurfaceUiKnobs, checkLeadingBlock } from "./ui-knobs.schema";

export const APPEARANCE_CONFIG_CHECK_VERSION = "2026-12-31";

export const AppearanceConfigSchema = z.strictObject({
  version: SchemaVersionSchema,
  digest: z.strictObject(SurfaceUiKnobs).superRefine(checkLeadingBlock),
  console: z.strictObject(ConsoleKnobs).superRefine(checkConsoleKnobs),
  console_style: ConsoleStyleSchema,
  assist: z.strictObject(SurfaceAssistKnobs),
  frame: FrameSchema,
  theme: ThemeSchema,
  chart: ChartSchema,
  story_comparison_colors: StoryComparisonColoursSchema,
  reader_palette: ReaderPaletteSchema,
  icons: IconsSchema,
  motion: MotionSchema,
}).superRefine((appearance, ctx) => {
  // A category painted in a health or movement colour would read as a verdict.
  for (const mode of ["light", "dark"] as const) {
    const claimed: readonly string[] = [
      ...CONFIDENCE_RAMP[mode], appearance.theme[`movement_good_${mode}`], appearance.theme[`movement_bad_${mode}`],
    ];
    if (appearance.console_style.colors[mode].categorical.some((colour) => claimed.includes(colour))) {
      reject(ctx, "categorical must be separate from confidence and movement",
        ["console_style", "colors", mode, "categorical"]);
    }
  }
  // A server drawing wider than the console can ever be is wrong on every first paint.
  if (appearance.frame.console_max_px !== null && appearance.chart.width_px > appearance.frame.console_max_px) {
    reject(ctx, "chart.width_px must not exceed frame.console_max_px", ["chart", "width_px"]);
  }
  checkArchiveWindow(appearance.digest.archive_window_days, appearance.console.window_presets, ctx,
    ["digest", "archive_window_days"]);
}).meta({
  version: APPEARANCE_CONFIG_CHECK_VERSION,
  readCompatibility: "Holds the committed config/appearance.json; a retired key is refused rather than migrated.",
  changelog: [
    { version: APPEARANCE_CONFIG_CHECK_VERSION, change: "Declare digest.offline_isolate_pages." },
    { version: "2026-12-28", change: "Add digest.story_board, the top-story card and Developing column knobs, and remove the lead weights only the pipeline could use." },
    { version: "2026-12-27", change: "Add the three judge entropy colours to each console theme." },
    { version: "2026-12-26", change: "Declare every knob the committed file names." },
  ],
});

export type AppearanceConfig = z.infer<typeof AppearanceConfigSchema>;
