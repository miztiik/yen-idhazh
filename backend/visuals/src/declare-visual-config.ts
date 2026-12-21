/** What governs deterministic visual planning and validation. */
import { z } from "zod";
import { VisualTypeSchema } from "./declare-visual-plan";

const VisualKindSchema = z.enum(["chart", "whowhat", "none"]);

export const NumberFormatConfigSchema = z.object({
  locale: z.string().regex(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/).default("en-GB"),
  si_prefix_from: z.number().finite().gt(0).default(1000),
  significant_digits: z.number().int().min(1).max(21).default(3),
}).strict();
export type NumberFormatConfig = z.infer<typeof NumberFormatConfigSchema>;

const NUMERIC_VISUAL_TYPES = [
  "bar",
  "dot",
  "line",
  "scatter",
  "bubble",
  "slope",
  "stacked_bar",
  "pie",
  "histogram",
] as const;

const VisualsConfigObjectSchema = z.object({
  enabled_kinds: z.array(VisualKindSchema).default(["chart"]),
  type_selection_enabled: z.boolean().default(false),
  enabled_types: z.array(VisualTypeSchema).min(1).max(18).default([...NUMERIC_VISUAL_TYPES]),
  downgrade_enabled: z.boolean().default(false),
  downgrade_lookback_days: z.number().int().min(1).default(30),
  downgrade_max_samples_per_type: z.number().int().min(1).default(256),
  min_chart_points: z.number().int().min(2).default(3),
  max_chart_points: z.number().int().min(2).default(8),
  evidence_max_chars: z.number().int().min(1).default(3200),
  evidence_max_readings: z.number().int().min(2).default(24),
  max_pie_parts: z.number().int().min(2).max(5).default(5),
  number_format: NumberFormatConfigSchema.default({
    locale: "en-GB",
    si_prefix_from: 1000,
    significant_digits: 3,
  }),
  histogram_bins: z.number().int().min(2).default(3),
  min_diagram_steps: z.number().int().min(2).default(3),
  max_diagram_steps: z.number().int().min(2).default(6),
  downgrade_floor_percentiles: z.array(z.number().int()).default([50, 75]),
  max_output_tokens: z.number().int().min(1).default(400),
  max_facts: z.number().int().min(2).default(16),
  max_label_characters: z.number().int().min(4).default(40),
  lead_words: z.number().int().min(1).default(150),
  request_timeout_minutes: z.number().finite().gt(0).default(2),
  asset_base_url: z.string().default(""),
}).strict().superRefine((config, context) => {
  const issue = (field: string, message: string): void => {
    context.addIssue({ code: "custom", path: [field], message });
  };
  const baseUrl = config.asset_base_url;
  if (baseUrl !== "") {
    if (!baseUrl.startsWith("https://")) {
      issue("asset_base_url", "visuals.asset_base_url is empty or begins with https://");
      return;
    }
    if (baseUrl.endsWith("/")) {
      issue("asset_base_url", "visuals.asset_base_url carries no trailing slash");
      return;
    }
    if (/[ \t?#]/.test(baseUrl)) {
      issue("asset_base_url", "visuals.asset_base_url carries no whitespace, query or fragment");
      return;
    }
  }
  if (config.max_chart_points < config.min_chart_points) {
    issue("max_chart_points", "max_chart_points is below min_chart_points");
    return;
  }
  if (
    config.max_pie_parts < config.min_chart_points ||
    config.max_pie_parts > config.max_chart_points
  ) {
    issue("max_pie_parts", "max_pie_parts is between the chart-point bounds and five");
    return;
  }
  if (config.max_diagram_steps < config.min_diagram_steps) {
    issue("max_diagram_steps", "max_diagram_steps is below min_diagram_steps");
    return;
  }
  if (
    config.histogram_bins < config.min_chart_points ||
    config.histogram_bins > config.max_chart_points
  ) {
    issue(
      "histogram_bins",
      "histogram_bins is a histogram's mark count, so it sits between min_chart_points and max_chart_points like every other type's",
    );
    return;
  }
  const rungs = config.downgrade_floor_percentiles;
  if (rungs.some(rung => rung < 0 || rung > 100)) {
    issue("downgrade_floor_percentiles", "a downgrade floor is a percentile, so it is between 0 and 100");
    return;
  }
  if (rungs.some((rung, index) => index > 0 && rung <= rungs[index - 1]!)) {
    issue(
      "downgrade_floor_percentiles",
      "each rung of the downgrade ladder is higher than the one above it, or the escalating floor does not escalate",
    );
    return;
  }
  if (config.enabled_kinds.includes("none")) {
    issue("enabled_kinds", "`none` is always reachable and is never listed as enabled");
    return;
  }
  if (new Set(config.enabled_types).size !== config.enabled_types.length) {
    issue("enabled_types", "visuals.enabled_types names each native type at most once");
    return;
  }
  if (config.downgrade_enabled && rungs.length === 0) {
    issue("downgrade_floor_percentiles", "visuals.downgrade_enabled requires downgrade_floor_percentiles");
  }
});

export const VisualsConfigSchema = z.preprocess((value, context) => {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    if (Object.hasOwn(value, "canvas_width")) {
      context.addIssue({
        code: "custom",
        message: "visuals.canvas_width is gone and nothing replaces it",
      });
      return z.NEVER;
    }
  }
  return value;
}, VisualsConfigObjectSchema);

export type VisualsConfig = z.infer<typeof VisualsConfigSchema>;
