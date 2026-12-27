/** How slow may an average test be, per config/test-marks.json, before it carries the slow mark? */
import { z } from "zod";

export const TEST_MARKS_CHECK_VERSION = "2026-12-26";

export const TestMarksSchema = z.strictObject({ slow_threshold_seconds: z.number().gt(0) }).meta({
  version: TEST_MARKS_CHECK_VERSION,
  readCompatibility: "Holds the committed config/test-marks.json.",
  changelog: [{ version: TEST_MARKS_CHECK_VERSION, change: "Declare the slow-mark threshold in TypeScript." }],
});
