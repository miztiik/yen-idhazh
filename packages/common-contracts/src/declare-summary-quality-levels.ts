/** What does each summary quality level mean? */

// A dimension that was not scored is null. No imports, so the browser can read these too.
export const SUMMARY_QUALITY_LEVELS = [0, 1, 2] as const;
export type SummaryQualityLevel = (typeof SUMMARY_QUALITY_LEVELS)[number];
export const SUMMARY_QUALITY_LEVEL_NAMES: Readonly<Record<SummaryQualityLevel, "Low" | "Partial" | "High">> = {
  2: "High", 1: "Partial", 0: "Low",
};
