/** How many stories does the test site's day seed into its page, per config/canary.json? */
import { z } from "zod";

export const CANARY_DAY_CHECK_VERSION = "2026-12-26";

export const CanaryDaySchema = z.strictObject({ shell_seed_items: z.int().min(1) }).meta({
  version: CANARY_DAY_CHECK_VERSION,
  readCompatibility: "Holds the committed config/canary.json.",
  changelog: [{ version: CANARY_DAY_CHECK_VERSION, change: "Declare the test-day settings in TypeScript." }],
});
