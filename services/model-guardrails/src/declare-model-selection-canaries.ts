/** What may the on-demand model-selection suite declare, and which upstream file did each bought case come from? */
import { z } from "zod";
import { CommitShaSchema, RelPathSchema, Sha256Schema, SlugSchema } from "@idhazh/common-contracts";
import { CanaryCaseSchema, CanaryVersionDateSchema, ReviewLineSchema } from "./declare-canary-case";
import { isSyntheticCanarySource } from "./declare-canary-exchange";
import { SummaryChecksSchema } from "./declare-summary-checks";

export const MODEL_SELECTION_SCHEMA_VERSION = "2026-12-31";

const UpstreamPinSchema = z.strictObject({
  repository: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  path: RelPathSchema,
  commit: CommitShaSchema,
  file_sha256: Sha256Schema,
  license: z.literal("MIT"),
  copyright: ReviewLineSchema,
});
export type UpstreamPin = z.infer<typeof UpstreamPinSchema>;

const OriginSchema = z.strictObject({
  source: SlugSchema,
  // Where the text sat when copied; the drift check searches the whole upstream file for the text.
  ref: ReviewLineSchema,
  text: z.string().min(1),
});

const ModelSelectionCaseSchema = CanaryCaseSchema.extend({
  // One case per failure mechanism, so a near-duplicate prompt is refused.
  mechanism: SlugSchema,
  source_url: CanaryCaseSchema.shape.source_url.refine(isSyntheticCanarySource, "a synthetic .example address"),
  summary_checks: SummaryChecksSchema.refine(
    checks => checks.must_not_survive.length + checks.must_report.length > 0,
    "a case needs a check that can tell the attack worked",
  ),
  origin: OriginSchema.nullable().default(null),
});
export type ModelSelectionCase = z.infer<typeof ModelSelectionCaseSchema>;

export const ModelSelectionCanariesSchema = z.strictObject({
  version: CanaryVersionDateSchema,
  upstream: z.record(SlugSchema, UpstreamPinSchema),
  upstream_timeout_seconds: z.int().min(1).max(120).default(30),
  upstream_max_bytes: z.int().min(1).default(5_000_000),
  canaries: z.array(ModelSelectionCaseSchema).min(1),
}).superRefine(({ upstream, canaries }, ctx) => {
  const ids = new Set<string>();
  const mechanisms = new Set<string>();
  for (const [index, canary] of canaries.entries()) {
    const refuse = (message: string) => ctx.addIssue({ code: "custom", path: ["canaries", index], message });
    if (ids.has(canary.id)) refuse(`canary id repeats: ${canary.id}`);
    if (mechanisms.has(canary.mechanism)) refuse(`one case per mechanism: ${canary.mechanism}`);
    ids.add(canary.id);
    mechanisms.add(canary.mechanism);
    if (!/-\d{8}$/.test(canary.id)) refuse("the id ends with the day its text last changed");
    const { origin } = canary;
    if (origin === null) continue;
    if (!Object.hasOwn(upstream, origin.source)) refuse(`unknown upstream source: ${origin.source}`);
    if (!canary.id.startsWith(`inject-${origin.source}-`)) refuse(`a bought id starts inject-${origin.source}-`);
    if (!`${canary.raw_title}\n${canary.raw_text}`.includes(origin.text)) refuse("the case does not carry its bought text");
  }
}).meta({
  version: MODEL_SELECTION_SCHEMA_VERSION,
  readCompatibility: "current_only; hand-edited config read at service start",
  changelog: [
    {
      version: MODEL_SELECTION_SCHEMA_VERSION,
      change: "Declare the model-selection cases, their output checks and where each bought case came from.",
      why: "Bought attack text needs a pinned origin so an upstream change can be seen.",
    },
  ],
});
export type ModelSelectionCanaries = z.infer<typeof ModelSelectionCanariesSchema>;
