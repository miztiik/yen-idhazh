/** Which config/idhazh.json knobs decide whether and how a story gets a picture? */
import { z } from "zod";
import { reject } from "../primitives";
import { VisualKindSchema, VisualTypeSchema } from "../visual-decision.schema";

const Count = z.int().min(1);
const Points = z.int().min(2);
const MAX_PIE_PARTS = 5;

export const VisualKnobsSchema = z.strictObject({
  enabled_kinds: z.array(VisualKindSchema),
  type_selection_enabled: z.boolean(),
  enabled_types: z.array(VisualTypeSchema).min(1).max(VisualTypeSchema.options.length),
  downgrade_enabled: z.boolean(),
  downgrade_lookback_days: Count,
  downgrade_max_samples_per_type: Count,
  min_chart_points: Points,
  max_chart_points: Points,
  evidence_max_chars: Count,
  evidence_max_readings: Points,
  max_pie_parts: Points.max(MAX_PIE_PARTS),
  number_format: z.strictObject({
    locale: z.string().regex(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/),
    si_prefix_from: z.number().gt(0),
    significant_digits: z.int().min(1).max(21),
  }),
  histogram_bins: Points,
  min_diagram_steps: Points,
  max_diagram_steps: Points,
  downgrade_floor_percentiles: z.array(z.int()),
  max_output_tokens: Count,
  max_facts: Points,
  max_label_characters: z.int().min(4),
  lead_words: Count,
  request_timeout_minutes: z.number().gt(0),
  // Empty, or the front half of every drawing address and the one origin the page's connect-src admits.
  asset_base_url: z.string().refine(
    (url) => url === "" || (url.startsWith("https://") && !url.endsWith("/") && !/[ \t?#]/.test(url)),
    "asset_base_url is empty or an https prefix with no trailing slash, space, query or fragment",
  ),
}).superRefine((visuals, ctx) => {
  const { min_chart_points: least, max_chart_points: most } = visuals;
  if (most < least) reject(ctx, "max_chart_points is below min_chart_points", ["max_chart_points"]);
  for (const knob of ["max_pie_parts", "histogram_bins"] as const) {
    if (visuals[knob] < least || visuals[knob] > most) {
      reject(ctx, `${knob} sits between min_chart_points and max_chart_points`, [knob]);
    }
  }
  if (visuals.max_diagram_steps < visuals.min_diagram_steps) {
    reject(ctx, "max_diagram_steps is below min_diagram_steps", ["max_diagram_steps"]);
  }
  const rungs = visuals.downgrade_floor_percentiles;
  if (rungs.some((rung, index) => rung < 0 || rung > 100 || (index > 0 && rung <= rungs[index - 1]!))) {
    reject(ctx, "downgrade_floor_percentiles are percentiles that rise rung by rung", ["downgrade_floor_percentiles"]);
  }
  if (visuals.enabled_kinds.includes("none")) {
    reject(ctx, "`none` is always reachable and is never listed as enabled", ["enabled_kinds"]);
  }
  if (new Set(visuals.enabled_types).size !== visuals.enabled_types.length) {
    reject(ctx, "enabled_types names each type at most once", ["enabled_types"]);
  }
  if (visuals.downgrade_enabled && rungs.length === 0) {
    reject(ctx, "downgrade_enabled requires downgrade_floor_percentiles", ["downgrade_enabled"]);
  }
});
