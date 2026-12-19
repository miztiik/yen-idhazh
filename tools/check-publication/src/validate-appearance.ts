import Ajv2020, { type AnySchema } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import {
  AppearanceConfigDefaults,
  AppearanceConfigJsonSchema,
} from "@idhazh/common-contracts/schemas/appearance-config";

type JsonRecord = Record<string, unknown>;

const ajv = new Ajv2020({
  allErrors: true, strict: false, useDefaults: true, unicodeRegExp: false,
});
addFormats(ajv);
const validateSchema = ajv.compile(AppearanceConfigJsonSchema as AnySchema);

const confidenceRamps: Record<"light" | "dark", readonly string[]> = {
  light: ["#1a7f4b", "#8a6300", "#b4331f"],
  dark: ["#4bbd84", "#d6a743", "#f0836c"],
} as const;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mergeDefaults(defaults: unknown, supplied: unknown): unknown {
  if (!isRecord(defaults) || !isRecord(supplied)) return supplied;
  const merged: JsonRecord = { ...defaults };
  for (const [key, value] of Object.entries(supplied)) {
    merged[key] = key in defaults ? mergeDefaults(defaults[key], value) : value;
  }
  return merged;
}

function record(value: unknown, label: string): JsonRecord {
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  return value;
}

function number(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${label} must be a finite number`);
  }
  return value;
}

function string(value: unknown, label: string): string {
  if (typeof value !== "string") throw new Error(`${label} must be a string`);
  return value;
}

function checkCustomInvariants(value: JsonRecord): void {
  const frame = record(value.frame, "frame");
  if (number(frame.gutter_min_px, "frame.gutter_min_px") > number(frame.gutter_max_px, "frame.gutter_max_px")) {
    throw new Error("frame.gutter_min_px must not exceed gutter_max_px");
  }
  if (number(frame.zone_aside_rem, "frame.zone_aside_rem") < number(frame.zone_rail_rem, "frame.zone_rail_rem")) {
    throw new Error("frame.zone_aside_rem must not be narrower than zone_rail_rem");
  }
  if (
    frame.console_max_px !== null
    && number(frame.console_max_px, "frame.console_max_px") < number(frame.reading_max_px, "frame.reading_max_px")
  ) {
    throw new Error("frame.console_max_px must not be narrower than reading_max_px");
  }
  const breakpoints = frame.breakpoints_px;
  if (
    !Array.isArray(breakpoints)
    || breakpoints.length !== 3
    || breakpoints.some((width) => typeof width !== "number")
    || new Set(breakpoints).size !== breakpoints.length
    || breakpoints[0]! >= breakpoints[1]!
    || breakpoints[1]! >= breakpoints[2]!
  ) {
    throw new Error("frame.breakpoints_px must be three ascending, distinct widths");
  }
  if (breakpoints[0]! <= number(frame.gutter_max_px, "frame.gutter_max_px") * 2) {
    throw new Error("frame.breakpoints_px[0] must leave room for both gutters");
  }

  const theme = record(value.theme, "theme");
  for (const mode of ["light", "dark"] as const) {
    const good = string(theme[`movement_good_${mode}`], `theme.movement_good_${mode}`).toLowerCase();
    const bad = string(theme[`movement_bad_${mode}`], `theme.movement_bad_${mode}`).toLowerCase();
    if (good === bad) throw new Error(`theme movement colors for ${mode} must differ`);
    if (confidenceRamps[mode].includes(good) || confidenceRamps[mode].includes(bad)) {
      throw new Error(`theme movement colors for ${mode} must not use the confidence ramp`);
    }
  }

  const chart = record(value.chart, "chart");
  const storyGeometry = record(chart.story_geometry, "chart.story_geometry");
  const motion = record(value.motion, "motion");
  if (
    number(motion.duration_fast_ms, "motion.duration_fast_ms")
    > number(motion.duration_base_ms, "motion.duration_base_ms")
  ) {
    throw new Error("motion.duration_fast_ms must not exceed duration_base_ms");
  }
  const dashArrays = storyGeometry.line_series_dash_arrays;
  if (!Array.isArray(dashArrays) || new Set(dashArrays).size !== dashArrays.length) {
    throw new Error("chart.story_geometry.line_series_dash_arrays must be distinct");
  }
  for (const value of dashArrays) {
    if (
      typeof value !== "string"
      || (value !== "none" && (
        value.trim() !== value
        || value.split(" ").some((part) => !/^[1-9]\d*$/.test(part))
      ))
    ) {
      throw new Error("chart.story_geometry.line_series_dash_arrays must contain valid SVG dash arrays");
    }
  }

  const colors = record(record(value.console_style, "console_style").colors, "console_style.colors");
  for (const mode of ["light", "dark"] as const) {
    const palette = record(colors[mode], `console_style.colors.${mode}`).categorical;
    if (!Array.isArray(palette) || palette.some((color) => typeof color !== "string")) {
      throw new Error(`console_style.colors.${mode}.categorical must be a list of colors`);
    }
    const movement = [
      string(theme[`movement_good_${mode}`], `theme.movement_good_${mode}`),
      string(theme[`movement_bad_${mode}`], `theme.movement_bad_${mode}`),
    ];
    if (palette.some((color) => confidenceRamps[mode].includes(color as never) || movement.includes(color as string))) {
      throw new Error(`console_style.colors.${mode}.categorical must be separate from confidence and movement`);
    }
  }

  const consoleMax = frame.console_max_px;
  if (consoleMax !== null && number(chart.width_px, "chart.width_px") > number(consoleMax, "frame.console_max_px")) {
    throw new Error("chart.width_px must not exceed frame.console_max_px");
  }

  const digest = record(value.digest, "digest");
  const console = record(value.console, "console");
  const presets = console.window_presets;
  if (!Array.isArray(presets) || !presets.includes(digest.archive_window_days)) {
    throw new Error("digest.archive_window_days must be one of console.window_presets");
  }
}

export function validateAppearanceConfig(raw: unknown): JsonRecord {
  const value = mergeDefaults(AppearanceConfigDefaults, raw);
  if (!validateSchema(value)) {
    const details = (validateSchema.errors ?? [])
      .map((error) => `${error.instancePath || "/"} ${error.message ?? "is invalid"}`)
      .join("; ");
    throw new Error(`config/appearance.json failed schema validation: ${details}`);
  }
  if (!isRecord(value)) throw new Error("config/appearance.json must be an object");
  checkCustomInvariants(value);
  return value;
}
