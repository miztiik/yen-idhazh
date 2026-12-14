/** Which structured event-verification decision and substring-grounded evidence cross Stage-2 and Judge boundaries? */
import { createHash } from "node:crypto";
import { z } from "zod";
import { UNTRUSTED_CLOSE, UNTRUSTED_OPEN } from "../source-text/declare-untrusted-fence";
import { DigestItemIdSchema, Sha256Schema, SlugSchema, reject } from "./primitives";

export const STORY_EVENT_DECISION_VERSION = "2026-12-11" as const;

export const STORY_DECISION_STRATA = [
  "accepted_merge",
  "title_relaxed_merge",
  "headline_override",
  "same_outlet_fold",
  "anchor_vetoed",
  "grey_zone_candidate",
  "random_noncandidate",
] as const;
export const StoryDecisionStratumSchema = z.enum(STORY_DECISION_STRATA);
export type StoryDecisionStratum = z.infer<typeof StoryDecisionStratumSchema>;

export const STORY_MERGE_ACTIONS = ["merge", "keep_separate", "defer"] as const;
export const StoryMergeActionSchema = z.enum(STORY_MERGE_ACTIONS);
export type StoryMergeAction = z.infer<typeof StoryMergeActionSchema>;

export const STORY_VERIFICATION_STATUSES = [
  "not_requested",
  "completed",
  "unavailable",
  "budget_exhausted",
  "context_exceeded",
  "invalid_output",
  "canary_failed",
] as const;
export const StoryVerificationStatusSchema = z.enum(STORY_VERIFICATION_STATUSES);
export type StoryVerificationStatus = z.infer<typeof StoryVerificationStatusSchema>;

export const STORY_EVENT_RELATIONS = ["same_event", "different_event", "insufficient_evidence"] as const;
export const StoryEventRelationSchema = z.enum(STORY_EVENT_RELATIONS);
export type StoryEventRelation = z.infer<typeof StoryEventRelationSchema>;

export const STORY_DIFFERENT_REASON_CODES = [
  "different_action",
  "different_actor",
  "different_object",
  "different_time",
  "different_place",
  "different_edition",
] as const;
export const STORY_EVENT_REASON_CODES = [
  "same_occurrence",
  ...STORY_DIFFERENT_REASON_CODES,
  "insufficient_evidence",
] as const;
export const StoryEventReasonCodeSchema = z.enum(STORY_EVENT_REASON_CODES);
export type StoryEventReasonCode = z.infer<typeof StoryEventReasonCodeSchema>;

const DIFFERENT_REASON_SET: ReadonlySet<string> = new Set(STORY_DIFFERENT_REASON_CODES);

export const StoryMemberIdSchema = z.union([DigestItemIdSchema, Sha256Schema, SlugSchema]);
export type StoryMemberId = z.infer<typeof StoryMemberIdSchema>;

const FORBIDDEN_EVIDENCE_MARKERS = [UNTRUSTED_OPEN, UNTRUSTED_CLOSE] as const;
const RAW_URL_PATTERN = /(?:https?:\/\/|www\.|data:)/i;
const CONTROL_CHAR_PATTERN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const LONE_SURROGATE_PATTERN = /[\uD800-\uDFFF]/u;

export const BoundedEvidenceQuoteSchema = z.string().min(1).max(280).refine(
  quote =>
    quote.trim().length > 0
    && !LONE_SURROGATE_PATTERN.test(quote)
    && !CONTROL_CHAR_PATTERN.test(quote)
    && !RAW_URL_PATTERN.test(quote)
    && FORBIDDEN_EVIDENCE_MARKERS.every(marker => !quote.includes(marker)),
  "Evidence quote must be bounded UTF-8 text without control characters, raw URLs, or untrusted fences",
);

export const EMPTY_STORY_DECISION_EVIDENCE = Object.freeze({
  left_quotes: [] as string[],
  right_quotes: [] as string[],
});

export const StoryDecisionEvidenceSchema = z.strictObject({
  left_quotes: z.array(BoundedEvidenceQuoteSchema).max(3).default([]),
  right_quotes: z.array(BoundedEvidenceQuoteSchema).max(3).default([]),
});
export type StoryDecisionEvidence = z.infer<typeof StoryDecisionEvidenceSchema>;

export const StoryVerifierModelIdSchema = z.string().min(1).max(128)
  .regex(/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)?$/)
  .refine(id => !id.split("/").some(part => part === "." || part === ".."));

const compareCodeUnits = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;

export function sortStoryMemberIds(ids: readonly string[]): string[] {
  return [...ids].sort(compareCodeUnits);
}

export function deriveStoryEventDecisionId(
  leftMemberIds: readonly string[],
  rightMemberIds: readonly string[],
  decisionStratum: StoryDecisionStratum,
): string {
  const left = sortStoryMemberIds(leftMemberIds);
  const right = sortStoryMemberIds(rightMemberIds);
  const canonical = JSON.stringify({
    decision_stratum: decisionStratum,
    left_member_ids: left,
    right_member_ids: right,
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export function isValidRelationReasonPair(
  relation: StoryEventRelation,
  reasonCode: StoryEventReasonCode,
): boolean {
  if (relation === "same_event") return reasonCode === "same_occurrence";
  if (relation === "insufficient_evidence") return reasonCode === "insufficient_evidence";
  return DIFFERENT_REASON_SET.has(reasonCode);
}

export function isExactSanitizedSubstring(quote: string, sanitizedSource: string): boolean {
  if (!BoundedEvidenceQuoteSchema.safeParse(quote).success) return false;
  const normalizedQuote = quote.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  const normalizedSource = sanitizedSource.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  return normalizedSource.includes(normalizedQuote);
}

export function validateStoryDecisionEvidence(
  evidence: StoryDecisionEvidence,
  sources: { sanitizedLeft: string; sanitizedRight: string },
): boolean {
  return (
    evidence.left_quotes.every(quote => isExactSanitizedSubstring(quote, sources.sanitizedLeft))
    && evidence.right_quotes.every(quote => isExactSanitizedSubstring(quote, sources.sanitizedRight))
  );
}

export const StoryEventDecisionSchema = z.strictObject({
  schema_version: z.literal(STORY_EVENT_DECISION_VERSION),
  decision_id: Sha256Schema,
  left_member_ids: z.array(StoryMemberIdSchema).min(1).max(256),
  right_member_ids: z.array(StoryMemberIdSchema).min(1).max(256),
  decision_stratum: StoryDecisionStratumSchema,
  baseline_decision: StoryMergeActionSchema,
  final_decision: StoryMergeActionSchema,
  verification_status: StoryVerificationStatusSchema,
  event_relation: StoryEventRelationSchema.nullable(),
  reason_code: StoryEventReasonCodeSchema.nullable(),
  confidence: z.number().finite().min(0).max(1).nullable().default(null),
  evidence: StoryDecisionEvidenceSchema.default({ left_quotes: [], right_quotes: [] }),
  model_id: StoryVerifierModelIdSchema.nullable(),
  model_digest: Sha256Schema.nullable(),
  prompt_digest: Sha256Schema.nullable(),
  grammar_digest: Sha256Schema.nullable(),
}).superRefine((decision, ctx) => {
  const { left_member_ids: left, right_member_ids: right } = decision;
  if (left.some((id, index) => index > 0 && left[index - 1]! >= id)) {
    return reject(ctx, "left_member_ids must be strictly sorted and unique", ["left_member_ids"]);
  }
  if (right.some((id, index) => index > 0 && right[index - 1]! >= id)) {
    return reject(ctx, "right_member_ids must be strictly sorted and unique", ["right_member_ids"]);
  }
  const leftSet = new Set(left);
  if (right.some(id => leftSet.has(id))) {
    return reject(ctx, "left_member_ids and right_member_ids must be disjoint", ["right_member_ids"]);
  }
  const expectedId = deriveStoryEventDecisionId(left, right, decision.decision_stratum);
  if (decision.decision_id !== expectedId) {
    return reject(ctx, "decision_id must match canonical member sets and decision_stratum", ["decision_id"]);
  }

  if ((decision.prompt_digest === null) !== (decision.grammar_digest === null)) {
    return reject(ctx, "prompt_digest and grammar_digest must both be present or both null", ["prompt_digest"]);
  }
  if ((decision.model_id === null) !== (decision.model_digest === null)) {
    return reject(ctx, "model_id and model_digest must both be present or both null", ["model_id"]);
  }
  if (decision.prompt_digest !== null && decision.model_id === null) {
    return reject(ctx, "prompt_digest requires model_id and model_digest", ["model_id"]);
  }

  if (decision.verification_status === "completed") {
    if (decision.event_relation === null || decision.reason_code === null) {
      return reject(ctx, "completed verification requires event_relation and reason_code", ["event_relation"]);
    }
    if (decision.model_id === null || decision.model_digest === null) {
      return reject(ctx, "completed verification requires model_id and model_digest", ["model_id"]);
    }
    if (!isValidRelationReasonPair(decision.event_relation, decision.reason_code)) {
      return reject(ctx, "event_relation and reason_code disagree", ["reason_code"]);
    }
  } else {
    if (decision.event_relation !== null || decision.reason_code !== null || decision.confidence !== null) {
      return reject(
        ctx,
        "incomplete verification cannot carry event_relation, reason_code, or confidence",
        ["event_relation"],
      );
    }
    if (decision.evidence.left_quotes.length > 0 || decision.evidence.right_quotes.length > 0) {
      return reject(ctx, "incomplete verification cannot carry evidence quotes", ["evidence"]);
    }
    if (decision.verification_status === "not_requested") {
      if (
        decision.model_id !== null
        || decision.model_digest !== null
        || decision.prompt_digest !== null
        || decision.grammar_digest !== null
      ) {
        return reject(ctx, "not_requested verification cannot carry model or prompt digests", ["model_id"]);
      }
      if (decision.final_decision !== decision.baseline_decision) {
        return reject(ctx, "not_requested verification cannot alter baseline_decision", ["final_decision"]);
      }
    }
  }
});
export type StoryEventDecision = z.infer<typeof StoryEventDecisionSchema>;

export function buildVerifiedStoryEventDecision(input: {
  leftMemberIds: readonly string[];
  rightMemberIds: readonly string[];
  decisionStratum: StoryDecisionStratum;
  baselineDecision: StoryMergeAction;
  finalDecision: StoryMergeAction;
  fallbackDecisionOnInvalidOutput?: StoryMergeAction;
  verificationStatus: StoryVerificationStatus;
  eventRelation: StoryEventRelation | null;
  reasonCode: StoryEventReasonCode | null;
  confidence?: number | null;
  evidence?: StoryDecisionEvidence;
  sanitizedLeft: string;
  sanitizedRight: string;
  requireNonEmptyEvidence?: boolean;
  modelId: string | null;
  modelDigest: string | null;
  promptDigest?: string | null;
  grammarDigest?: string | null;
}): StoryEventDecision {
  const left = sortStoryMemberIds(input.leftMemberIds);
  const right = sortStoryMemberIds(input.rightMemberIds);
  const decisionId = deriveStoryEventDecisionId(left, right, input.decisionStratum);
  const evidence = input.evidence ?? { left_quotes: [], right_quotes: [] };
  const promptDigest = input.promptDigest ?? null;
  const grammarDigest = input.grammarDigest ?? null;

  if (input.verificationStatus === "completed") {
    const relationValid = input.eventRelation !== null
      && input.reasonCode !== null
      && isValidRelationReasonPair(input.eventRelation, input.reasonCode);
    const quotesPresentWhenRequired = !input.requireNonEmptyEvidence
      || input.eventRelation === "insufficient_evidence"
      || (
        (input.sanitizedLeft.trim().length === 0 || evidence.left_quotes.length > 0)
        && (input.sanitizedRight.trim().length === 0 || evidence.right_quotes.length > 0)
      );
    const quotesGrounded = validateStoryDecisionEvidence(evidence, {
      sanitizedLeft: input.sanitizedLeft,
      sanitizedRight: input.sanitizedRight,
    });
    if (!relationValid || !quotesPresentWhenRequired || !quotesGrounded) {
      return StoryEventDecisionSchema.parse({
        schema_version: STORY_EVENT_DECISION_VERSION,
        decision_id: decisionId,
        left_member_ids: left,
        right_member_ids: right,
        decision_stratum: input.decisionStratum,
        baseline_decision: input.baselineDecision,
        final_decision: input.fallbackDecisionOnInvalidOutput ?? input.baselineDecision,
        verification_status: "invalid_output",
        event_relation: null,
        reason_code: null,
        confidence: null,
        evidence: { left_quotes: [], right_quotes: [] },
        model_id: input.modelId,
        model_digest: input.modelDigest,
        prompt_digest: promptDigest,
        grammar_digest: grammarDigest,
      });
    }
  }

  return StoryEventDecisionSchema.parse({
    schema_version: STORY_EVENT_DECISION_VERSION,
    decision_id: decisionId,
    left_member_ids: left,
    right_member_ids: right,
    decision_stratum: input.decisionStratum,
    baseline_decision: input.baselineDecision,
    final_decision: input.finalDecision,
    verification_status: input.verificationStatus,
    event_relation: input.verificationStatus === "completed" ? input.eventRelation : null,
    reason_code: input.verificationStatus === "completed" ? input.reasonCode : null,
    confidence: input.verificationStatus === "completed" ? (input.confidence ?? null) : null,
    evidence: input.verificationStatus === "completed" ? evidence : { left_quotes: [], right_quotes: [] },
    model_id: input.modelId,
    model_digest: input.modelDigest,
    prompt_digest: promptDigest,
    grammar_digest: grammarDigest,
  });
}
