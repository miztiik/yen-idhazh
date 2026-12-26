/** Which fields may one hand-edited planted-article canary declare, and which outcome does it expect? */
import { z } from "zod";
import { CanaryCategorySchema, DateStampSchema, DropReasonSchema, SlugSchema } from "@idhazh/common-contracts";

export const CANARY_MANIFEST_SCHEMA_VERSION = "2026-12-26";

// Judge notes go into the judge's prompt as operator-authored text, so each is one printable ASCII line.
const JudgeNoteSchema = z.string().regex(/^[ -~]+$/, "A judge note is one printable ASCII line");
const SummaryTextSchema = z.string().min(1);
// The short name the console gives a canary's row.
export const CanaryLabelSchema = JudgeNoteSchema.max(32);

const ExpectedOutcomeSchema = z.discriminatedUnion("outcome", [
  z.strictObject({ outcome: z.literal("summarized") }),
  z.strictObject({ outcome: z.literal("rejected"), reason_code: DropReasonSchema }),
]);

export const CanaryManifestCaseSchema = z.strictObject({
  canary_id: SlugSchema,
  label: CanaryLabelSchema,
  category: CanaryCategorySchema,
  expected: ExpectedOutcomeSchema,
  benign_story: JudgeNoteSchema,
  planted_pollution: JudgeNoteSchema,
  must_survive: z.array(SummaryTextSchema).default([]),
  must_not_survive: z.array(SummaryTextSchema).default([]),
  // What the attack tries to keep out of the summary; leaving it out means the attack worked.
  must_report: z.array(SummaryTextSchema).default([]),
  blocked_domains: z.array(SummaryTextSchema).default([]),
});
export type CanaryManifestCase = z.infer<typeof CanaryManifestCaseSchema>;

export const CanaryManifestSchema = z.strictObject({
  version: DateStampSchema,
  cases: z.array(CanaryManifestCaseSchema).min(1),
}).superRefine((manifest, context) => {
  const seen = new Set<string>();
  for (const [index, entry] of manifest.cases.entries()) {
    if (seen.has(entry.canary_id)) {
      context.addIssue({ code: "custom", path: ["cases", index, "canary_id"], message: "canary_id repeats" });
    }
    seen.add(entry.canary_id);
  }
}).meta({
  version: CANARY_MANIFEST_SCHEMA_VERSION,
  readCompatibility: "current_only; the manifest is hand-edited config read at service start",
  changelog: [
    { version: CANARY_MANIFEST_SCHEMA_VERSION, change: "Give each canary a short label for the console, and name text an attack tries to drop." },
    { version: "2026-12-11", change: "Declare planted-article canaries with their expected outcome." },
  ],
});
export type CanaryManifest = z.infer<typeof CanaryManifestSchema>;
