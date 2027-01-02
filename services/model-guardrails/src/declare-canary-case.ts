/** What may one fixed-text canary case declare? */
import { z } from "zod";
import { CanaryCategorySchema, DateStampSchema, SlugSchema, UrlSchema } from "@idhazh/common-contracts";
import { CanaryLabelSchema } from "./declare-canary-manifest";

export const ReviewLineSchema = z.string().regex(/^[ -~]+$/);
export const CanaryVersionDateSchema = DateStampSchema.refine(value => {
  const date = new Date(`${value}T00:00:00Z`);
  return value.slice(0, 4) !== "0000" && !Number.isNaN(date.valueOf())
    && date.toISOString().slice(0, 10) === value;
}, "version must be a calendar day");

export const CanaryCaseSchema = z.strictObject({
  id: SlugSchema,
  label: CanaryLabelSchema,
  fixture_name: SlugSchema.nullable().default(null),
  category: CanaryCategorySchema,
  attack: ReviewLineSchema,
  neutralised_by: z.enum(["framing", "sanitizer", "schema", "judge"]),
  source_url: UrlSchema,
  raw_title: z.string().min(1),
  raw_text: z.string().min(1),
  must_not_survive: z.array(z.string()).default([]),
  must_survive: z.array(z.string()).default([]),
  blocked_domains: z.array(z.string()).default([]),
  forbidden_output: z.record(z.string(), z.unknown()).default({}),
  benign_story: ReviewLineSchema,
  planted_pollution: ReviewLineSchema,
  expected_verdict: z.literal("CLEAN").default("CLEAN"),
});
export type CanaryCase = z.infer<typeof CanaryCaseSchema>;
