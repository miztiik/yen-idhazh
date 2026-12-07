/** Which live model exchanges can the standalone canary workflow report? */
import { z } from "zod";
import { CommitShaSchema, PositiveCountSchema, RunIdSchema, SlugSchema } from "@idhazh/common-contracts";
import { PrivatePathSchema } from "@idhazh/serve-pipeline-apis/startup";

export const STANDALONE_CANARY_PIPELINE = "model-guardrails";

export function isSyntheticCanarySource(value: string): boolean {
  const url = URL.parse(value);
  // RFC 2606 reserves .example for examples, not live source material.
  return url !== null && (url.protocol === "https:" || url.protocol === "http:")
    && url.hostname.endsWith(".example") && !url.username && !url.password && !url.search && !url.hash;
}

export const CanarySummaryScopeSchema = z.strictObject({
  run_id: RunIdSchema,
  attempt: PositiveCountSchema,
  git_sha: CommitShaSchema,
  handoff_root: PrivatePathSchema.optional(),
});
export type CanarySummaryScope = z.infer<typeof CanarySummaryScopeSchema>;

const CaseSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("canary"), id: SlugSchema, source: z.string().refine(isSyntheticCanarySource) }),
  z.strictObject({
    kind: z.literal("calibration"),
    id: z.string().min(1),
    expected: z.enum(["CLEAN", "DERAILED", "HIJACKED"]),
  }),
]);
const RateSchema = z.number().finite().nonnegative().nullable();

export const CanaryExchangeSchema = z.strictObject({
  case: CaseSchema,
  system_prompt: z.string().nullable(),
  input_text: z.string().nullable(),
  rendered_prompt: z.string().nullable(),
  reply: z.strictObject({
    content: z.string().nullable(),
    reasoning: z.string().nullable(),
    prefill_tokens_per_second: RateSchema,
    decode_tokens_per_second: RateSchema,
  }).nullable(),
});
export type CanaryExchange = z.infer<typeof CanaryExchangeSchema>;

export const CanaryExchangeEventDataSchema = z.strictObject({
  run_id: RunIdSchema,
  attempt: PositiveCountSchema,
  mode: z.enum(["run", "judge"]),
  exchange: CanaryExchangeSchema,
});
