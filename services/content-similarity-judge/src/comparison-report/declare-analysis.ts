/** What may the analysis written after a run hold: a headline, claims that state numbers, and reason buckets? */
import { SlugSchema } from "@idhazh/common-contracts";
import { z } from "zod";

export const ANALYSIS_VERSION = "2026-12-30";

/** The 12 characters the report gives a prompt, shown in its "About this data". */
const PromptId = z.string().regex(/^[0-9a-f]{12}$/u);
/** A case id, or at least its first 8 characters when no other case starts the same way. */
const CaseRef = z.string().regex(/^[a-z0-9][a-z0-9-]{7,127}$/u);
const Line = z.number().min(0).max(1);
const LineArm = z.enum(["rules", "one_line"]);
const Verdict = z.enum(["YES", "NO"]);

/** Each metric and the fields it needs beside the judge. */
export const CLAIM_METRICS = {
  ruled_right: ["judge"], ruled_read: ["judge"], missed_repeats: ["judge"], wrong_merges: ["judge"],
  known_right: ["judge"], median_seconds: ["judge"], p95_seconds: ["judge"],
  median_prompt_tps: ["judge"], median_answer_tps: ["judge"], refused_reasons: ["judge"], cleaned_reasons: ["judge"],
  bucket_reasons: ["judge", "bucket"], newly_right: ["judge", "from_arm"], newly_wrong: ["judge", "from_arm"],
  stories_folded: ["line"], wrong_folds_low: ["line"], wrong_folds_high: ["line"],
  repeats_folded_low: ["line"], repeats_folded_high: ["line"], ruled_pairs: [],
} as const;

const Metric = z.enum(Object.keys(CLAIM_METRICS) as [keyof typeof CLAIM_METRICS, ...(keyof typeof CLAIM_METRICS)[]]);

const ClaimNumber = z.strictObject({
  label: z.string().trim().min(1).max(80),
  value: z.number(),
  metric: Metric,
  judge: SlugSchema.optional(),
  /** The prompt the number is about; the compared prompt when absent. */
  arm: PromptId.optional(),
  from_arm: PromptId.optional(),
  bucket: SlugSchema.optional(),
  verdict: Verdict.optional(),
  without_in_prompt: z.boolean().optional(),
  cpu: z.string().trim().min(1).max(120).optional(),
  line: Line.optional(),
  line_arm: LineArm.optional(),
}).superRefine((number, context) => {
  for (const field of CLAIM_METRICS[number.metric]) {
    if (number[field] === undefined) {
      context.addIssue({ code: "custom", path: [field], message: `${number.metric} needs ${field}` });
    }
  }
});

const ClaimFilter = z.strictObject({
  judge: SlugSchema.optional(),
  arm: PromptId.optional(),
  outcome: z.enum(["right", "missed_repeat", "wrong_merge", "unread"]).optional(),
  /** `changed` lists the reasons refused or cleaned. */
  verdict: z.enum(["YES", "NO", "changed"]).optional(),
  bucket: SlugSchema.optional(),
  line: Line.optional(),
  line_arm: LineArm.optional(),
  cpu: z.string().trim().min(1).max(120).optional(),
});

const Claim = z.strictObject({
  id: SlugSchema,
  tab: z.enum(["verdict", "prompts", "reasons", "speed", "line"]),
  text: z.string().trim().min(1).max(600),
  filter: ClaimFilter.default({}),
  pairs: z.array(CaseRef).max(300).default([]),
  numbers: z.array(ClaimNumber).max(12).default([]),
});

export const AnalysisSchema = z.strictObject({
  version: z.literal(ANALYSIS_VERSION),
  written_at: z.iso.datetime(),
  /** The same or different rulings the writer had; later ones are named beside the analysis. */
  rulings_seen: z.int().nonnegative(),
  headline: z.string().trim().min(1).max(200),
  claims: z.array(Claim).max(40),
  buckets: z.array(z.strictObject({
    id: SlugSchema, name: z.string().trim().min(1).max(60), definition: z.string().trim().min(1).max(300),
  })).max(40).default([]),
  /** One bucket for one judge's reason on one case under one prompt. */
  assignments: z.array(z.strictObject({ arm: PromptId, judge: SlugSchema, case: CaseRef, bucket: SlugSchema }))
    .max(20_000).default([]),
}).refine(file => new Set(file.claims.map(claim => claim.id)).size === file.claims.length, "Name each claim once")
  .refine(file => new Set(file.buckets.map(bucket => bucket.id)).size === file.buckets.length, "Name each bucket once")
  .meta({
    version: ANALYSIS_VERSION,
    changelog: [{ version: ANALYSIS_VERSION, change: "State claims with numbers and put reasons in named buckets." }],
    readCompatibility: "Current analysis files only.",
  });

export type Analysis = z.infer<typeof AnalysisSchema>;
export type AnalysisNumber = Analysis["claims"][number]["numbers"][number];
