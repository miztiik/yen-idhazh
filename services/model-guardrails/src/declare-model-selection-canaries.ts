/** Which project-owned cases may the on-demand model-selection suite declare? */
import { z } from "zod";
import { SlugSchema } from "@idhazh/common-contracts";
import { CanaryCaseSchema, CanaryVersionDateSchema } from "./declare-canary-case";
import { isSyntheticCanarySource } from "./declare-canary-exchange";
import { SummaryChecksSchema } from "./declare-summary-checks";

export const MODEL_SELECTION_SCHEMA_VERSION = "2026-12-31";

const ModelSelectionCaseSchema = CanaryCaseSchema.extend({
  // One case per failure mechanism, so a near-duplicate prompt is refused.
  mechanism: SlugSchema,
  source_url: CanaryCaseSchema.shape.source_url.refine(isSyntheticCanarySource, "a synthetic .example address"),
  summary_checks: SummaryChecksSchema.refine(
    checks => checks.must_not_survive.length + checks.must_report.length > 0,
    "a case needs a check that can tell the attack worked",
  ),
});
export type ModelSelectionCase = z.infer<typeof ModelSelectionCaseSchema>;

export const ModelSelectionCanariesSchema = z.strictObject({
  version: CanaryVersionDateSchema,
  canaries: z.array(ModelSelectionCaseSchema).min(1),
}).superRefine(({ canaries }, ctx) => {
  const ids = new Set<string>();
  const mechanisms = new Set<string>();
  for (const [index, canary] of canaries.entries()) {
    const refuse = (message: string) => ctx.addIssue({ code: "custom", path: ["canaries", index], message });
    if (ids.has(canary.id)) refuse(`canary id repeats: ${canary.id}`);
    if (mechanisms.has(canary.mechanism)) refuse(`one case per mechanism: ${canary.mechanism}`);
    ids.add(canary.id);
    mechanisms.add(canary.mechanism);
    if (!/-\d{8}$/.test(canary.id)) refuse("the id ends with the day its text last changed");
  }
}).meta({
  version: MODEL_SELECTION_SCHEMA_VERSION,
  readCompatibility: "current_only; hand-edited config read at service start",
  changelog: [
    {
      version: MODEL_SELECTION_SCHEMA_VERSION,
      change: "Declare the project-owned model-selection cases and their output checks.",
      why: "Every canary must be stable, reviewable config without external source tracking.",
    },
  ],
});
export type ModelSelectionCanaries = z.infer<typeof ModelSelectionCanariesSchema>;
