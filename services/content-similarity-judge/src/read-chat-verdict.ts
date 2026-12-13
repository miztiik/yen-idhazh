/** Accept only normally finished assistant verdicts and substring-grounded occurrence verifications. */
import {
  isExactSanitizedSubstring,
  isValidRelationReasonPair,
  StoryEventReasonCodeSchema,
  StoryEventRelationSchema,
  type StoryEventReasonCode,
  type StoryEventRelation,
} from "@idhazh/common-contracts";
import { z } from "zod";
import { VerdictSchema } from "./read-similarity-config";

const VerdictContent = z.strictObject({ verdict: VerdictSchema });
const { $schema: _dialect, ...schema } = z.toJSONSchema(VerdictContent, { target: "draft-7" });
export const VERDICT_JSON_SCHEMA = schema;

const EventVerificationContent = z.strictObject({
  event_relation: StoryEventRelationSchema,
  reason_code: StoryEventReasonCodeSchema,
  left_evidence: z.string().min(1).max(240).nullable(),
  right_evidence: z.string().min(1).max(240).nullable(),
});
export const EVENT_VERIFICATION_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["event_relation", "reason_code", "left_evidence", "right_evidence"],
  properties: {
    event_relation: {
      type: "string",
      enum: [...StoryEventRelationSchema.options],
    },
    reason_code: {
      type: "string",
      enum: [...StoryEventReasonCodeSchema.options],
    },
    left_evidence: {
      anyOf: [{ type: "string", minLength: 1, maxLength: 240 }, { type: "null" }],
    },
    right_evidence: {
      anyOf: [{ type: "string", minLength: 1, maxLength: 240 }, { type: "null" }],
    },
  },
} as const;
const Reply = z.object({
  choices: z.tuple([z.object({
    index: z.literal(0),
    finish_reason: z.literal("stop"),
    message: z.object({
      role: z.literal("assistant"), content: z.string(), refusal: z.null().optional(),
      tool_calls: z.tuple([]).nullable().optional(), function_call: z.null().optional(),
    }),
  })]),
});
const refused = { verdict: null, margin: null, window: null };
export function readChatVerdict(reply: Record<string, unknown>) {
  if ("error" in reply) return refused;
  const parsed = Reply.safeParse(reply);
  if (!parsed.success) return refused;
  let content: unknown;
  try {
    content = JSON.parse(parsed.data.choices[0].message.content);
  } catch (error) {
    if (error instanceof SyntaxError) return refused;
    throw error;
  }
  const answer = VerdictContent.safeParse(content);
  if (!answer.success) return refused;
  return { verdict: answer.data.verdict, margin: null, window: null };
}

export type EventVerificationReading =
  | {
    status: "completed";
    event_relation: StoryEventRelation;
    reason_code: StoryEventReasonCode;
    left_evidence: string | null;
    right_evidence: string | null;
  }
  | { status: "invalid_output" };

export function readEventVerification(
  reply: Record<string, unknown>,
  sanitizedFirst: string,
  sanitizedSecond: string,
): EventVerificationReading {
  if ("error" in reply) return { status: "invalid_output" };
  const parsed = Reply.safeParse(reply);
  if (!parsed.success) return { status: "invalid_output" };
  let content: unknown;
  try {
    content = JSON.parse(parsed.data.choices[0].message.content);
  } catch (error) {
    if (error instanceof SyntaxError) return { status: "invalid_output" };
    throw error;
  }
  const answer = EventVerificationContent.safeParse(content);
  if (!answer.success) return { status: "invalid_output" };
  const { event_relation, reason_code, left_evidence, right_evidence } = answer.data;
  if (!isValidRelationReasonPair(event_relation, reason_code)) {
    return { status: "invalid_output" };
  }
  if (event_relation !== "insufficient_evidence") {
    if (sanitizedFirst.trim().length > 0 && left_evidence === null) return { status: "invalid_output" };
    if (sanitizedSecond.trim().length > 0 && right_evidence === null) return { status: "invalid_output" };
  }
  if (left_evidence !== null && !isExactSanitizedSubstring(left_evidence, sanitizedFirst)) {
    return { status: "invalid_output" };
  }
  if (right_evidence !== null && !isExactSanitizedSubstring(right_evidence, sanitizedSecond)) {
    return { status: "invalid_output" };
  }
  return {
    status: "completed",
    event_relation,
    reason_code,
    left_evidence,
    right_evidence,
  };
}
