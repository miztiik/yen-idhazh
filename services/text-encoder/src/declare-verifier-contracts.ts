/** Which native Stage-2 story-pair verification contracts cross the owned text-encoder boundary? */
import {
  BoundedEvidenceQuoteSchema,
  isValidRelationReasonPair,
  StoryEventReasonCodeSchema,
  StoryEventRelationSchema,
} from "@idhazh/common-contracts";
import { z } from "zod";

export const VERIFY_STORY_PAIRS_VERSION = "2026-12-11" as const;
export const VERIFY_STORY_PAIRS_PATH = `/api/${VERIFY_STORY_PAIRS_VERSION}/verify-story-pairs` as const;
export const VERIFIER_RUNTIME = "transformers-js-onnx-fp32" as const;

const positive = z.int().positive();
const count = z.int().nonnegative();
const unit = z.number().finite().min(0).max(1);
const duration = z.number().finite().nonnegative();
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const revision = z.string().regex(/^[0-9a-f]{40}$/);
const runtimeVersion = z.string().regex(/^\d+\.\d+\.\d+$/);
const utf8 = z.string().refine(text => !/[\uD800-\uDFFF]/u.test(text), "Must be valid UTF-8");

export const VerifierPresetFileSchema = z.string().regex(/^config\/text-encoder\/presets\/[a-z0-9-]+\.json$/);
export const VerifierAssetPathSchema = z.enum([
  "config.json",
  "tokenizer.json",
  "tokenizer_config.json",
  "onnx/model.onnx",
  "onnx/model.onnx_data",
]);
export const REQUIRED_VERIFIER_ASSETS = [
  "config.json",
  "tokenizer.json",
  "tokenizer_config.json",
  "onnx/model.onnx",
] as const;

export const VerifierHeadKindSchema = z.enum(["nli_3way", "binary_2way", "logit_1way"]);
export type VerifierHeadKind = z.infer<typeof VerifierHeadKindSchema>;

export const NliLabelIndicesSchema = z.strictObject({
  contradiction: z.int().min(0).max(2),
  entailment: z.int().min(0).max(2),
  neutral: z.int().min(0).max(2),
}).refine(
  indices => new Set([indices.contradiction, indices.entailment, indices.neutral]).size === 3,
  "NLI label indices must be a permutation of 0, 1, 2",
);
export type NliLabelIndices = z.infer<typeof NliLabelIndicesSchema>;

export const DEFAULT_VERIFIER_THRESHOLDS = Object.freeze({
  mean_entail_min: 0.55,
  directional_entail_min: 0.78,
  min_directional_entail_for_same: 0.22,
  max_contra_for_same: 0.25,
  contra_different_min: 0.45,
  mutual_non_entail_max: 0.18,
  binary_same_min: 0.7,
  min_directional_binary_for_same: 0.5,
  binary_different_max: 0.3,
});

export const VerifierThresholdsSchema = z.strictObject({
  mean_entail_min: unit.default(DEFAULT_VERIFIER_THRESHOLDS.mean_entail_min),
  directional_entail_min: unit.default(DEFAULT_VERIFIER_THRESHOLDS.directional_entail_min),
  min_directional_entail_for_same: unit.default(DEFAULT_VERIFIER_THRESHOLDS.min_directional_entail_for_same),
  max_contra_for_same: unit.default(DEFAULT_VERIFIER_THRESHOLDS.max_contra_for_same),
  contra_different_min: unit.default(DEFAULT_VERIFIER_THRESHOLDS.contra_different_min),
  mutual_non_entail_max: unit.default(DEFAULT_VERIFIER_THRESHOLDS.mutual_non_entail_max),
  binary_same_min: unit.default(DEFAULT_VERIFIER_THRESHOLDS.binary_same_min),
  min_directional_binary_for_same: unit.default(DEFAULT_VERIFIER_THRESHOLDS.min_directional_binary_for_same),
  binary_different_max: unit.default(DEFAULT_VERIFIER_THRESHOLDS.binary_different_max),
}).refine(
  thresholds =>
    thresholds.mutual_non_entail_max < thresholds.mean_entail_min
    && thresholds.min_directional_entail_for_same <= thresholds.mean_entail_min
    && thresholds.mean_entail_min <= thresholds.directional_entail_min
    && thresholds.max_contra_for_same < thresholds.contra_different_min
    && thresholds.binary_different_max < thresholds.binary_same_min
    && thresholds.min_directional_binary_for_same <= thresholds.binary_same_min,
  "Verifier probability thresholds must preserve non-overlapping decision regions",
);
export type VerifierThresholds = z.infer<typeof VerifierThresholdsSchema>;

const verifierModelFields = {
  model_id: z.string().regex(/^[\w.-]+\/[\w.-]+$/).refine(
    id => id.split("/").every(part => part !== "." && part !== ".."),
  ),
  revision,
  runtime: z.literal(VERIFIER_RUNTIME),
  head_kind: VerifierHeadKindSchema,
  max_tokens: positive.max(8192),
};

export const VerifierPresetSchema = z.strictObject({
  version: z.literal(VERIFY_STORY_PAIRS_VERSION),
  changelog: z.array(z.strictObject({ version: z.iso.date(), change: z.string().min(1) }))
    .min(1).max(5).refine(entries =>
      entries[0]?.version === VERIFY_STORY_PAIRS_VERSION
      && entries.every((entry, index) => index === 0 || entry.version < entries[index - 1]!.version)),
  ...verifierModelFields,
  runtime_versions: z.strictObject({
    bun: runtimeVersion,
    transformers_js: runtimeVersion,
    onnxruntime_node: runtimeVersion,
  }),
  label_indices: NliLabelIndicesSchema.nullable().default(null),
  thresholds: VerifierThresholdsSchema.default(DEFAULT_VERIFIER_THRESHOLDS),
  threads: positive,
  assets: z.array(z.strictObject({ path: VerifierAssetPathSchema, bytes: positive, sha256 }))
    .min(REQUIRED_VERIFIER_ASSETS.length)
    .max(VerifierAssetPathSchema.options.length)
    .refine(assets => {
      const paths = new Set(assets.map(asset => asset.path));
      return paths.size === assets.length && REQUIRED_VERIFIER_ASSETS.every(required => paths.has(required));
    }),
}).refine(
  preset => (preset.head_kind === "nli_3way") === (preset.label_indices !== null),
  "nli_3way presets require explicit label_indices; binary/logit presets omit them",
);
export type VerifierPreset = z.infer<typeof VerifierPresetSchema>;

export const VerifierIdentitySchema = z.strictObject({
  ...verifierModelFields,
  preset_sha256: sha256,
});
export type VerifierIdentity = z.infer<typeof VerifierIdentitySchema>;

export const VerifyPairInputSchema = z.strictObject({
  left_title: utf8,
  left_summary: utf8,
  right_title: utf8,
  right_summary: utf8,
});
export type VerifyPairInput = z.infer<typeof VerifyPairInputSchema>;

export const VerifyStoryPairsRequestSchema = z.strictObject({
  pairs: z.array(VerifyPairInputSchema).min(1),
  max_verified_pairs: positive.optional(),
  max_verify_ms: positive.optional(),
});
export type VerifyStoryPairsRequest = z.infer<typeof VerifyStoryPairsRequestSchema>;

export function boundedVerifyRequest(maxPairs: number) {
  return VerifyStoryPairsRequestSchema.extend({
    pairs: VerifyStoryPairsRequestSchema.shape.pairs.max(maxPairs),
  });
}

const CompletedPairVerificationSchema = z.strictObject({
  status: z.literal("completed"),
  event_relation: StoryEventRelationSchema,
  reason_code: StoryEventReasonCodeSchema,
  confidence: unit,
  left_quotes: z.array(BoundedEvidenceQuoteSchema).max(3),
  right_quotes: z.array(BoundedEvidenceQuoteSchema).max(3),
  tokens_in: positive,
}).refine(
  result => isValidRelationReasonPair(result.event_relation, result.reason_code),
  "Completed verification event_relation and reason_code must agree",
);

export const NonCompletedVerificationStatusSchema = z.enum([
  "unavailable",
  "budget_exhausted",
  "context_exceeded",
  "invalid_output",
]);

const SkippedPairVerificationSchema = z.strictObject({
  status: NonCompletedVerificationStatusSchema,
  tokens_in: count,
});

export const VerifiedPairResultSchema = z.discriminatedUnion("status", [
  CompletedPairVerificationSchema,
  SkippedPairVerificationSchema,
]);
export type VerifiedPairResult = z.infer<typeof VerifiedPairResultSchema>;

export const VerifierWorkSchema = z.strictObject({
  tokens_in: count,
  successful_texts: count,
  forwards: count,
  model_seconds: duration,
  elapsed_ms: duration,
  skips: count,
}).refine(work => work.successful_texts * 2 <= work.forwards || work.forwards === 0);
export type VerifierWork = z.infer<typeof VerifierWorkSchema>;

export const VerifyStoryPairsResultSchema = z.strictObject({
  version: z.literal(VERIFY_STORY_PAIRS_VERSION),
  status: z.enum(["ready", "unavailable"]),
  verifier: VerifierIdentitySchema.nullable(),
  results: z.array(VerifiedPairResultSchema).min(1),
  work: VerifierWorkSchema,
}).refine(payload => {
  if ((payload.status === "ready") !== (payload.verifier !== null)) return false;
  if (payload.status === "unavailable" && payload.results.some(item => item.status !== "unavailable")) {
    return false;
  }
  const completed = payload.results.filter(item => item.status === "completed");
  return payload.work.successful_texts === completed.length
    && payload.work.skips === payload.results.length - completed.length;
});
export type VerifyStoryPairsResult = z.infer<typeof VerifyStoryPairsResultSchema>;
