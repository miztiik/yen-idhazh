/** Verify StoryEventDecision invariants and exact-substring evidence grounding at the boundary. */
import { expect, test } from "bun:test";
import {
  buildVerifiedStoryEventDecision,
  deriveStoryEventDecisionId,
  isExactSanitizedSubstring,
  STORY_EVENT_DECISION_VERSION,
  StoryEventDecisionSchema,
} from "../src/schemas/story-event-decision.schema";
import {
  DrawSamplingSchema,
  JUDGE_DECISION_STRATA,
  SAMPLING_VERSION,
  validateDecisionStrataCells,
} from "../src/story-draw/declare-story-draw";

const MODEL_DIGEST = "a".repeat(64);
const PROMPT_DIGEST = "b".repeat(64);
const GRAMMAR_DIGEST = "c".repeat(64);

const LEFT_TEXT = "Meridian Semiconductor reported Q3 revenue of US$2.4 billion on Monday.";
const RIGHT_TEXT = "US securities regulators sued Meridian Semiconductor in federal court on Tuesday.";

test("accepts completed same_event and different_event decisions with exact sanitized substrings", () => {
  const different = buildVerifiedStoryEventDecision({
    leftMemberIds: ["tech-02", "tech-01"],
    rightMemberIds: ["tech-03"],
    decisionStratum: "accepted_merge",
    baselineDecision: "merge",
    finalDecision: "keep_separate",
    verificationStatus: "completed",
    eventRelation: "different_event",
    reasonCode: "different_action",
    confidence: 0.91,
    evidence: {
      left_quotes: ["reported Q3 revenue of US$2.4 billion"],
      right_quotes: ["sued Meridian Semiconductor in federal court"],
    },
    sanitizedLeft: LEFT_TEXT,
    sanitizedRight: RIGHT_TEXT,
    requireNonEmptyEvidence: true,
    modelId: "qwen3.8-9b-q5km-distill",
    modelDigest: MODEL_DIGEST,
    promptDigest: PROMPT_DIGEST,
    grammarDigest: GRAMMAR_DIGEST,
  });

  expect(different.left_member_ids).toEqual(["tech-01", "tech-02"]);
  expect(different.decision_id).toBe(
    deriveStoryEventDecisionId(["tech-01", "tech-02"], ["tech-03"], "accepted_merge"),
  );
  expect(different.verification_status).toBe("completed");
  expect(different.event_relation).toBe("different_event");
  expect(different.reason_code).toBe("different_action");
  expect(different.final_decision).toBe("keep_separate");
});

test("downgrades fabricated, case-changed, fence-leaking, or URL-bearing quotes to invalid_output", () => {
  for (const badQuote of [
    "reported Q4 revenue of US$2.4 billion",
    "meridian semiconductor reported q3",
    "<<<UNTRUSTED_SOURCE_TEXT>>>",
    "https://example.test/leak",
  ]) {
    expect(isExactSanitizedSubstring(badQuote, `${LEFT_TEXT} https://example.test/leak`)).toBe(false);
  }

  const downgraded = buildVerifiedStoryEventDecision({
    leftMemberIds: ["tech-01"],
    rightMemberIds: ["tech-03"],
    decisionStratum: "grey_zone_candidate",
    baselineDecision: "keep_separate",
    finalDecision: "merge",
    fallbackDecisionOnInvalidOutput: "defer",
    verificationStatus: "completed",
    eventRelation: "same_event",
    reasonCode: "same_occurrence",
    confidence: 0.88,
    evidence: {
      left_quotes: ["invented quote not in left text"],
      right_quotes: ["sued Meridian Semiconductor"],
    },
    sanitizedLeft: LEFT_TEXT,
    sanitizedRight: RIGHT_TEXT,
    requireNonEmptyEvidence: true,
    modelId: "qwen3.8-9b-q5km-distill",
    modelDigest: MODEL_DIGEST,
    promptDigest: PROMPT_DIGEST,
    grammarDigest: GRAMMAR_DIGEST,
  });

  expect(downgraded.verification_status).toBe("invalid_output");
  expect(downgraded.event_relation).toBeNull();
  expect(downgraded.reason_code).toBeNull();
  expect(downgraded.confidence).toBeNull();
  expect(downgraded.evidence).toEqual({ left_quotes: [], right_quotes: [] });
  expect(downgraded.final_decision).toBe("defer");
});

test("enforces relation-reason bijection, member disjointness, and not_requested invariants", () => {
  const decisionId = deriveStoryEventDecisionId(["world-01"], ["world-02"], "accepted_merge");
  const base = {
    schema_version: STORY_EVENT_DECISION_VERSION,
    decision_id: decisionId,
    left_member_ids: ["world-01"],
    right_member_ids: ["world-02"],
    decision_stratum: "accepted_merge" as const,
    baseline_decision: "merge" as const,
    final_decision: "merge" as const,
    verification_status: "completed" as const,
    event_relation: "same_event" as const,
    reason_code: "same_occurrence" as const,
    confidence: 0.8,
    evidence: { left_quotes: [], right_quotes: [] },
    model_id: "Xenova/nli-deberta-v3-xsmall",
    model_digest: MODEL_DIGEST,
    prompt_digest: null,
    grammar_digest: null,
  };
  expect(StoryEventDecisionSchema.safeParse(base).success).toBe(true);

  expect(StoryEventDecisionSchema.safeParse({
    ...base,
    reason_code: "different_action",
  }).success).toBe(false);

  expect(StoryEventDecisionSchema.safeParse({
    ...base,
    right_member_ids: ["world-01"],
    decision_id: deriveStoryEventDecisionId(["world-01"], ["world-01"], "accepted_merge"),
  }).success).toBe(false);

  expect(StoryEventDecisionSchema.safeParse({
    ...base,
    verification_status: "not_requested",
    event_relation: null,
    reason_code: null,
    confidence: null,
    model_id: null,
    model_digest: null,
    final_decision: "keep_separate",
  }).success).toBe(false);

  expect(StoryEventDecisionSchema.safeParse({
    ...base,
    verification_status: "unavailable",
    event_relation: null,
    reason_code: null,
    confidence: null,
    model_id: null,
    model_digest: null,
  }).success).toBe(true);
});

test("DrawSamplingSchema preserves 2026-11-29 compatibility and validateDecisionStrataCells checks stratum cells", () => {
  const baseSlices = [
    { bucket: "fully_dissimilar" as const, low: -1, high: 0.64 },
    { bucket: "lower_thin" as const, low: 0.64, high: 0.76 },
    { bucket: "middle_coarse" as const, low: 0.76, high: 0.79 },
    { bucket: "upper_thin" as const, low: 0.79, high: 0.91 },
    { bucket: "fully_similar" as const, low: 0.91, high: 1 },
  ];
  const parsed = DrawSamplingSchema.parse({
    version: SAMPLING_VERSION,
    date: "2026-12-08",
    run_id: "2026-12-09-1",
    attempt: 1,
    merge_floor: 0.85,
    lower_threshold: 0.7,
    lower_anchor: 0.7,
    half_width: 0.06,
    pair_budget: 150,
    slices: baseSlices,
  });
  expect(parsed.version).toBe("2026-11-29");

  const decision_strata = JUDGE_DECISION_STRATA.map(stratum => (
    stratum === "accepted_merge"
      ? { stratum, eligible_count: 10, sampled_count: 4, sampling_probability: 0.4 }
      : { stratum, eligible_count: 0, sampled_count: 0, sampling_probability: 0 }
  ));
  expect(validateDecisionStrataCells(
    baseSlices.length,
    150,
    decision_strata,
    [{ slice_index: 3, stratum: "accepted_merge", eligible_count: 10, sampled_count: 4 }],
  )).toBe(true);
  expect(validateDecisionStrataCells(
    baseSlices.length,
    150,
    decision_strata,
    [{ slice_index: 3, stratum: "accepted_merge", eligible_count: 9, sampled_count: 4 }],
  )).toBe(false);
});
